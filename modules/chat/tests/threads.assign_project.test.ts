// threads.assign_project (2.0 threads and data, slice T3): the seven ways a 1.0 chat reached a project become one projectId. First match wins, a clash is returned and never guessed, a dry run writes nothing, undo puts it back.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addMember, ensure, insertThread, threadBy } from "../projections.ts";
import { DANA, INTAKE, LEO, MAYA, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const A = "prj_a";
const B = "prj_b";
const host = (hn: Harness) => hn.as({ kind: "service", id: "svc_host" });
const link = (hn: Harness, input: Record<string, unknown>) => h["threads.assign_project"]!(host(hn), { idempotencyKey: "k", ...input });
const proj = (hn: Harness, id: string) => threadBy(hn.db, id)!.projectId;

function seed(hn: Harness) {
  ensure(hn.db);
  const mk = (o: Parameters<typeof insertThread>[1]) => insertThread(hn.ctx, o).id;
  return {
    channelMain: mk({ kind: "channel", channelId: "chn_p", listed: false }),
    movedChat: mk({ kind: "chat", recordId: "rec_p", listed: true }),
    askPane: mk({ kind: "ask", scopeType: "project", scopeId: A, listed: false }),
    taskChat: mk({ kind: "thread", scopeType: "task", scopeId: "tsk_p", listed: false }),
    filed: mk({ kind: "chat", listed: true }),
    goalChat: mk({ kind: "chat", listed: true }),
    crewChat: mk({ kind: "helper", listed: false }),
    alone: mk({ kind: "chat", listed: true }),
  };
}

test("one fixture per pointer: each of the seven puts its thread under the project", async () => {
  const hn = harness();
  const s = seed(hn);
  const out = await link(hn, {
    links: [
      { pointer: 1, projectId: A, channelId: "chn_p" },
      { pointer: 2, projectId: A, recordId: "rec_p" },
      { pointer: 3, projectId: A },
      { pointer: 4, projectId: A, taskId: "tsk_p" },
      { pointer: 5, projectId: A, threadId: s.filed },
      { pointer: 6, projectId: A, threadId: s.goalChat },
      { pointer: 7, projectId: A, threadId: s.crewChat },
    ],
  });
  assert.deepEqual([out.linked, out.unchanged, out.conflicts.length, out.empty], [7, 0, 0, 0]);
  for (const id of [s.channelMain, s.movedChat, s.askPane, s.taskChat, s.filed, s.goalChat, s.crewChat]) assert.equal(proj(hn, id), A, id);
  assert.equal(proj(hn, s.alone), undefined, "a chat no pointer names stays on its own");
  const reach = (id: string) => threadBy(hn.db, id)!.reach;
  assert.deepEqual(
    [s.channelMain, s.movedChat, s.askPane, s.taskChat, s.filed, s.goalChat, s.crewChat].map(reach),
    ["project", "people", "people", "people", "people", "people", "project"],
    "a chat that was private to its members in 1.0 stays with them; the project own channel is open to the project; a task chat and a goal chat are kind chat and were private to their members (post.ts isPrivateRoot)",
  );
});

test("a thread two pointers name for different projects takes the lower pointer, and the clash is returned and logged by id", async () => {
  const hn = harness();
  const s = seed(hn);
  const warned: unknown[] = [];
  const ctx = { ...host(hn), log: { warn: (m: string, a: unknown) => warned.push([m, a]) } };
  const out = await h["threads.assign_project"]!(ctx, {
    links: [
      { pointer: 6, projectId: B, threadId: s.movedChat },
      { pointer: 2, projectId: A, recordId: "rec_p" },
    ],
  });
  assert.equal(proj(hn, s.movedChat), A);
  assert.deepEqual(out.conflicts, [{ threadId: s.movedChat, kept: A, other: B, pointer: 6 }]);
  assert.equal(warned.length, 1);
  assert.ok(!JSON.stringify(warned).includes("body"), "ids only");
});

test("a thread that already has another project keeps it", async () => {
  const hn = harness();
  const s = seed(hn);
  await link(hn, { links: [{ pointer: 6, projectId: B, threadId: s.alone }] });
  const out = await link(hn, { links: [{ pointer: 6, projectId: A, threadId: s.alone }] });
  assert.equal(proj(hn, s.alone), B);
  assert.equal(out.linked, 0);
  assert.equal(out.conflicts.length, 1);
});

test("running it twice changes nothing the second time", async () => {
  const hn = harness();
  const s = seed(hn);
  const links = [{ pointer: 2, projectId: A, recordId: "rec_p" }, { pointer: 6, projectId: A, threadId: s.goalChat }];
  await link(hn, { links });
  const again = await link(hn, { links });
  assert.deepEqual([again.linked, again.unchanged], [0, 2]);
});

test("a dry run counts and writes nothing; a link that names no chat is counted as empty", async () => {
  const hn = harness();
  const s = seed(hn);
  const out = await link(hn, { dryRun: true, links: [{ pointer: 2, projectId: A, recordId: "rec_p" }, { pointer: 1, projectId: A, channelId: "chn_none" }] });
  assert.deepEqual([out.dryRun, out.linked, out.empty], [true, 1, 1]);
  assert.equal(proj(hn, s.movedChat), undefined);
});

test("undo puts a project back only on the threads that still carry it", async () => {
  const hn = harness();
  const s = seed(hn);
  await link(hn, { links: [{ pointer: 6, projectId: A, threadId: s.goalChat }, { pointer: 6, projectId: B, threadId: s.alone }] });
  const out = await link(hn, { undo: true, links: [{ pointer: 6, projectId: A, threadId: s.goalChat }, { pointer: 6, projectId: A, threadId: s.alone }] });
  assert.deepEqual([out.linked, out.unchanged], [1, 1]);
  assert.equal(proj(hn, s.goalChat), undefined);
  assert.equal(threadBy(hn.db, s.goalChat)!.reach, "project", "an empty reach reads as the project");
  assert.equal(proj(hn, s.alone), B, "a thread of another project is left alone");
});

test("only the Space itself runs it: a person and an agent are refused and nothing is written", async () => {
  const hn = harness();
  const s = seed(hn);
  const links = [{ pointer: 6, projectId: A, threadId: s.alone }];
  assert.equal(await failure(() => h["threads.assign_project"]!(hn.ctx, { links })), "permission.no_grant");
  assert.equal(await failure(() => h["threads.assign_project"]!(hn.agent(INTAKE, DANA), { links })), "permission.no_grant");
  assert.equal(proj(hn, s.alone), undefined);
});

test("a thread takes its reach from its root: a crew job under a private chat and the main chat of an invite-only channel are with their people, an open channel stays with the project", async () => {
  const hn = harness();
  ensure(hn.db);
  let n = 0;
  const key = () => `rk${++n}`;
  const invite = (await h["channels.create"]!(hn.ctx, { name: "closed", visibility: "invite", idempotencyKey: key() })).channel;
  const open = (await h["channels.create"]!(hn.ctx, { name: "open", visibility: "public", idempotencyKey: key() })).channel;
  const lead = insertThread(hn.ctx, { kind: "chat", listed: true }).id;
  const crew = insertThread(hn.ctx, { kind: "helper", parentThreadId: lead, listed: false }).id;
  const crewDeep = insertThread(hn.ctx, { kind: "helper", parentThreadId: crew, listed: false }).id;
  const out = await link(hn, {
    links: [
      { pointer: 1, projectId: A, channelId: invite.channelId },
      { pointer: 1, projectId: B, channelId: open.channelId },
      { pointer: 7, projectId: A, threadId: crew },
      { pointer: 7, projectId: A, threadId: crewDeep },
    ],
  });
  assert.equal(out.conflicts.length, 0);
  const reach = (id: string) => threadBy(hn.db, id)!.reach;
  assert.equal(reach(invite.mainThreadId), "people", "pointer 1 on an invite-only channel");
  assert.equal(reach(open.mainThreadId), "project", "pointer 1 on an open channel");
  assert.equal(reach(crew), "people", "pointer 7 under a private chat");
  assert.equal(reach(crewDeep), "people", "and a helper under that helper");
  assert.equal(proj(hn, lead), undefined, "the private chat itself was not named, so it is not under a project");
});

test("a crew job under a group chat is seated with the people of that chat, so the others keep reading it as they did in 1.0", async () => {
  const hn = harness();
  ensure(hn.db);
  const lead = insertThread(hn.ctx, { kind: "chat", listed: true }).id;
  addMember(hn.ctx, lead, DANA);
  addMember(hn.ctx, lead, MAYA);
  addMember(hn.ctx, lead, LEO);
  const crew = insertThread(hn.ctx, { kind: "helper", parentThreadId: lead, listed: false }).id;
  addMember(hn.ctx, crew, DANA, "owner");
  addMember(hn.ctx, crew, "usr_stranger");
  await link(hn, { links: [{ pointer: 7, projectId: A, threadId: crew }] });
  const people = (id: string) => hn.rows("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL", id).map((r) => String(r["principal"])).filter((p) => p.startsWith("usr_")).sort();
  assert.deepEqual(people(crew), people(lead), "the crew job has the chat's people, no more, no fewer");
  assert.ok(people(crew).includes(LEO) && people(crew).includes(MAYA));
  // a dry run seats no one
  const crew2 = insertThread(hn.ctx, { kind: "helper", parentThreadId: lead, listed: false }).id;
  addMember(hn.ctx, crew2, DANA, "owner");
  await link(hn, { dryRun: true, links: [{ pointer: 7, projectId: A, threadId: crew2 }] });
  assert.deepEqual(people(crew2), [DANA]);
});

test("a chat a person moved or filed under a project in 1.0 has that project as its scope; another scope is kept; undo clears only what was set", async () => {
  const hn = harness();
  ensure(hn.db);
  const moved = insertThread(hn.ctx, { kind: "chat", starter: DANA, recordId: "rec_p", listed: true }).id;
  const filed = insertThread(hn.ctx, { kind: "chat", starter: DANA, listed: true }).id;
  const goalChat = insertThread(hn.ctx, { kind: "chat", scopeType: "goal", scopeId: "gol_one", listed: true }).id;
  const ask = insertThread(hn.ctx, { kind: "ask", scopeType: "project", scopeId: A, listed: false }).id;
  const links = [
    { pointer: 2, projectId: A, recordId: "rec_p" },
    { pointer: 5, projectId: A, threadId: filed },
    { pointer: 5, projectId: A, threadId: goalChat },
    { pointer: 3, projectId: A },
  ];
  const scope = (id: string) => [threadBy(hn.db, id)!.scopeType, threadBy(hn.db, id)!.scopeId];
  await link(hn, { dryRun: true, links });
  assert.deepEqual(scope(moved), [undefined, undefined], "a dry run writes nothing");
  await link(hn, { links });
  assert.deepEqual(scope(moved), ["project", A]);
  assert.deepEqual(scope(filed), ["project", A]);
  assert.deepEqual(scope(goalChat), ["goal", "gol_one"], "a goal's chat keeps the goal");
  assert.deepEqual(scope(ask), ["project", A], "an Ask pane is what it was");
  // linked by an earlier run that did not set the scope: the next run owes it, and counts nothing new
  hn.db.run("UPDATE chat_thread SET scopeType = NULL, scopeId = NULL WHERE id = ?", moved);
  const again = await link(hn, { links });
  assert.equal(again.linked, 0);
  assert.deepEqual(scope(moved), ["project", A]);
  await link(hn, { undo: true, links });
  assert.deepEqual(scope(moved), [undefined, undefined]);
  assert.deepEqual(scope(goalChat), ["goal", "gol_one"]);
  assert.deepEqual(scope(ask), ["project", A], "undo does not take an Ask pane's own scope");
});

test("the scope is set only if the person who moved or filed the chat still has edit on the project today; otherwise the chat is mapped without it", async () => {
  const hn = harness({
    calls: {
      "access.check": (i) => ({ decision: { effect: (i as { principal?: { id?: string } }).principal?.id === DANA ? "allow" : "deny" } }),
    },
  });
  ensure(hn.db);
  const still = insertThread(hn.ctx, { kind: "chat", starter: DANA, recordId: "rec_p", listed: true }).id;
  const lost = insertThread(hn.ctx, { kind: "chat", starter: MAYA, listed: true }).id;
  const nobody = insertThread(hn.ctx, { kind: "chat", listed: true }).id;
  const out = await link(hn, {
    links: [
      { pointer: 2, projectId: A, recordId: "rec_p" },
      { pointer: 5, projectId: A, threadId: lost },
      { pointer: 5, projectId: A, threadId: nobody },
    ],
  });
  assert.equal(out.linked, 3, "all three are under the project");
  const t = (id: string) => threadBy(hn.db, id)!;
  assert.deepEqual([t(still).scopeType, t(still).scopeId], ["project", A], "the mover still has edit");
  assert.deepEqual([proj(hn, lost), t(lost).scopeType], [A, undefined], "the mover lost edit: mapped, no scope");
  assert.deepEqual([proj(hn, nobody), t(nobody).scopeType], [A, undefined], "no starter to ask: mapped, no scope");
  // an answer that cannot be had counts as no
  const dark = harness({ calls: { "access.check": () => { throw new Error("not available"); } } });
  ensure(dark.db);
  const c = insertThread(dark.ctx, { kind: "chat", starter: DANA, listed: true }).id;
  await link(dark, { links: [{ pointer: 5, projectId: A, threadId: c }] });
  assert.deepEqual([proj(dark, c), threadBy(dark.db, c)!.scopeType], [A, undefined]);
});
