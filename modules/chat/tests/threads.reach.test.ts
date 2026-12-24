// threads.set_reach and threads.read_summary (2.0 threads and data, slices T7 and T8): a person narrows a thread to some of the project's people, the people are recorded by id, an agent cannot, and a narrowed thread's summary is refused to anyone outside it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { membersOf, threadBy } from "../projections.ts";
import { ensureTranscript } from "../handlers/g24d.ts";
import { DANA, INTAKE, LEO, MAYA, assertEventsConform, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `k${++n}`;
const PRJ = "prj_alpha";
const BOB = "usr_bob";

/** Who manages the project, as the door answers: nobody unless a test says so (a person who started a thread is its starter, not a manager). */
const managers = new Set<string>();
function world(onProject: string[] = [DANA, MAYA, LEO, BOB]) {
  managers.clear();
  return harness({
    calls: {
      "access.check": (i) => {
        const a = i["action"] as { level: string };
        const who = (i["principal"] as { id: string }).id;
        return { decision: { effect: a.level === "manage" && !managers.has(who) ? "deny" : "allow" } };
      },
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: onProject.map((p) => ({ principal: p, role: "member", kind: "person" })) }),
    },
  });
}
async function mk(hn: Harness, people: string[] = [MAYA, LEO]) {
  const id = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], projectId: PRJ, idempotencyKey: k() })).thread.threadId as string;
  hn.db.run("INSERT INTO chat_thread_member (id, thread, principal, role, version, updated_at) VALUES (?, ?, ?, 'member', 0, 1), (?, ?, ?, 'member', 0, 1)", "thm_a" + id, id, people[0], "thm_b" + id, id, people[1]);
  return id;
}
const reach = (hn: Harness, id: string) => threadBy(hn.db, id)!.reach;

test("a person narrows a thread: the people are recorded by id, the others leave it, the owner stays, the answer says it is not yet enforced below the thread", async () => {
  const hn = world();
  const id = await mk(hn);
  hn.clear();
  const r = await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA, BOB], idempotencyKey: k() });
  assert.equal(r.thread.reach, "people");
  assert.equal(r.enforced, false);
  assert.deepEqual(membersOf(hn.db, id).filter((p) => p.startsWith("usr_")).sort(), [BOB, DANA, MAYA].sort());
  assert.deepEqual(hn.named("channel.member_removed").map((e) => e.payload["personId"]), [LEO]);
  assert.deepEqual(hn.named("thread.updated").map((e) => e.payload), [{ threadId: id, fields: ["reach"] }, { threadId: id, fields: ["home"], home: "spc_chattest", reach: "people" }]);
  assert.deepEqual(assertEventsConform(hn), []);
  assert.deepEqual(contractErrors("threads.set_reach", "out", r), []);
});

test("an agent cannot narrow a thread, nor can a person's agent for them; nothing is written", async () => {
  const hn = world();
  const id = await mk(hn);
  hn.clear();
  assert.equal(await failure(() => h["threads.set_reach"]!(hn.agent(INTAKE, DANA), { threadId: id, reach: "people", people: [MAYA] })), "permission.role_lacks_permission");
  assert.equal(reach(hn, id), "project");
  assert.deepEqual(hn.names(), []);
});

test("it can never reach past the project: someone not on it is refused", async () => {
  const hn = world([DANA, MAYA]);
  const id = await mk(hn);
  assert.equal(await failure(() => h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [BOB] })), "validation.bad_input");
  assert.equal(reach(hn, id), "project");
});

test("when who is on the project cannot be checked, the thread still closes, to its owner and the person narrowing it (M-3), and the names are not taken", async () => {
  const dark = world([]);
  const other = await mk(dark);
  await h["threads.set_reach"]!(dark.ctx, { threadId: other, reach: "people", people: [MAYA] });
  assert.equal(reach(dark, other), "people");
  const seated = dark.rows("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL AND principal LIKE 'usr_%'", other).map((r) => r["principal"]);
  assert.deepEqual(seated, [DANA], "Maya and Leo, who were in it, are out, and Maya was not added on an unchecked say-so");
  assert.deepEqual(dark.callLog.filter((c) => c.cap === "access.reach_grant").flatMap((c) => (c.input as { give?: string[] }).give ?? []), []);
});

test("a thread on its own has no project to narrow; people are ids of people", async () => {
  const hn = world();
  const own = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() })).thread.threadId as string;
  assert.equal(await failure(() => h["threads.set_reach"]!(hn.ctx, { threadId: own, reach: "people", people: [MAYA] })), "validation.bad_input");
  const id = await mk(hn);
  assert.equal(await failure(() => h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [INTAKE] })), "validation.bad_input");
});

test("opening it again returns it to the project; saying the same thing twice changes nothing", async () => {
  const hn = world();
  const id = await mk(hn);
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA] });
  hn.clear();
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "project" });
  assert.equal(reach(hn, id), "project");
  hn.clear();
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "project" });
  assert.deepEqual(hn.names(), []);
  assert.equal(await failure(() => h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "project", people: [MAYA] })), "validation.bad_input");
});

function summarise(hn: Harness, threadId: string, text: string) {
  ensureTranscript(hn.db);
  hn.db.run("INSERT INTO chat_transcript_summary (thread, summary, upToIdx, upToTurn, updatedAt) VALUES (?, ?, 4, 1, 99)", threadId, text);
}

test("read_summary carries the thread it came from and its reach; a thread with no summary says so plainly", async () => {
  const hn = world();
  const id = await mk(hn);
  assert.deepEqual(await h["threads.read_summary"]!(hn.ctx, { threadId: id }), { summary: "", upToIdx: 0, updatedAt: 0, source: id, reach: "project" });
  summarise(hn, id, "We agreed the price.");
  const r = await h["threads.read_summary"]!(hn.ctx, { threadId: id });
  assert.deepEqual([r.summary, r.source, r.upToIdx], ["We agreed the price.", id, 4]);
  assert.deepEqual(contractErrors("threads.read_summary", "out", r), []);
});

test("a narrowed thread's summary is refused to anyone outside it, and to an agent acting for them", async () => {
  const hn = world();
  const id = await mk(hn);
  summarise(hn, id, "Only for two.");
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA] });
  assert.equal((await h["threads.read_summary"]!(hn.person(MAYA), { threadId: id })).reach, "people");
  assert.equal((await h["threads.read_summary"]!(hn.ctx, { threadId: id })).summary, "Only for two.");
  assert.equal(await failure(() => h["threads.read_summary"]!(hn.person(LEO), { threadId: id })), "validation.not_found");
  assert.equal(await failure(() => h["threads.read_summary"]!(hn.agent(INTAKE, LEO), { threadId: id })), "validation.not_found", "an agent works for its asker's standing");
  assert.equal((await h["threads.read_summary"]!(hn.agent(INTAKE, MAYA), { threadId: id })).source, id, "and an agent acting for someone inside it may read");
  assert.equal(await failure(() => h["threads.read_summary"]!(hn.ctx, { threadId: "thr_none" })), "validation.not_found");
});

test("opening a narrowed thread to the whole project is for its starter or someone who manages the project, not any member who can load it", async () => {
  const hn = world();
  const id = await mk(hn);
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA] });
  assert.equal(await failure(() => h["threads.set_reach"]!(hn.person(MAYA), { threadId: id, reach: "project" })), "permission.role_lacks_permission");
  assert.equal(reach(hn, id), "people", "nothing changed");
  managers.add(MAYA);
  await h["threads.set_reach"]!(hn.person(MAYA), { threadId: id, reach: "project" });
  assert.equal(reach(hn, id), "project", "a manager of the project may");
  managers.clear();
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA] });
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "project" });
  assert.equal(reach(hn, id), "project", "and so may the starter, with no standing on the project");
});
