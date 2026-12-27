// What an agent writes on a task reaches everybody who can open that task, now or after it is handed on (guard, ways out 1, 2 and 9).
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import { alice, as, bob, bot, cara, newTask, support } from "../fixtures/seed.ts";
import type { Assignee } from "../projections.ts";
import { handlers, hostCalls } from "../impl.ts";
import { ASK_THEMSELVES, NO_WORDS, wordsAlong, wordsShut } from "../handlers/read-words.ts";
import { wouldRefuse } from "../handlers/would-refuse.ts";
import { taskShared } from "../../../host/src/gateway/task-shared.ts";
import { keepReadsIn } from "../../../host/src/seams/answer-kept.ts";
import { noteRead, outsidePlace, takeReads } from "../../../host/src/seams/answer-reads.ts";

let n = 0;
/** Bob may not open the record rec_h. `alsoShut` are tasks he can not open either. */
function world(o: { everyone?: () => readonly string[]; alone?: boolean; nothingMissing?: (people: readonly string[], r: { type: string; id: string | null; unseen?: Readonly<Record<string, readonly string[]>> }, askers: readonly string[]) => boolean } = {}) {
  const alsoShut = new Set<string>();
  /** closed to one named person */
  const alsoShutTo = new Map<string, string>();
  /** the people in the chat with the agent */
  const inChat = new Set<string>([alice.id]);
  const h = harness({
    closed: (who, r) => alsoShutTo.get(r.id ?? "") === who || (who === bob.id && (r.id === "rec_h" || alsoShut.has(r.id ?? ""))),
    everyone: o.everyone ?? (() => [alice.id, bob.id, cara.id]),
    ...(o.alone ? { aloneIn: () => true } : {}),
    ...(o.nothingMissing ? { nothingMissing: o.nothingMissing } : {}),
  });
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  for (const c of ["threads.members.add", "threads.members.remove", "threads.add_agent", "threads.remove_agent"]) h.callee(c, () => ({}));
  h.callee("chat.post", () => ({ message: {} }));
  h.callee("threads.get", () => ({ thread: { kind: "chat", members: [...inChat].map((id) => ({ kind: "person", id })) } }));
  h.callee("access.principals.get", () => ({ principal: { name: "Someone", owner: alice.id } }));
  const chat = `thr_words${++n}`;
  const agent = (thread = chat) => ({ id: bot.id, kind: "agent" as const, actingFor: alice.id, thread });
  const read = (): void => {
    noteRead({ thread: chat, agent: bot.id, asker: alice.id, resource: { type: "record", id: "rec_h" } });
    takeReads(chat, bot.id, alice.id);
  };
  /** a task of Alice with the agent on it; `open` says whether Bob can open it */
  const task = async (open: boolean): Promise<string> => {
    const id = (await h.call("tasks.create", newTask({ assigned: bot }), as(alice))).task.id as string;
    if (!open) alsoShut.add(id);
    return id;
  };
  const kept = (id: string) => h.db.all("SELECT resource_id FROM tasks_read WHERE task_id = ?", id).length;
  return { h, agent, read, task, kept, alsoShut, alsoShutTo, inChat };
}
type World = ReturnType<typeof world>;
const refused = (e: unknown): boolean => codeOf(e) === "validation.precondition_failed" && reasonOf(e) === "not_open_to_everyone";
const note = (w: World, id: string, thread?: string) =>
  w.h.call("tasks.working_notes.set", { taskId: id, key: "brief", value: "Walk away at 310k" }, w.agent(thread));
const give = (w: World, id: string, to: Assignee, who: Parameters<World["h"]["call"]>[2]) =>
  w.h.call("tasks.assign", { taskId: id, slot: "reviewer", to }, who);

test("an agent does not write on a task somebody can open who may not open what it read", async () => {
  const w = world();
  const id = await w.task(true);
  w.read();
  await assert.rejects(note(w, id), refused);
  await assert.rejects(w.h.call("tasks.update", { taskId: id, summary: "Walk away at 310k" }, w.agent()), refused);
  assert.equal(w.kept(id), 0, "a change that was refused leaves nothing behind");
});

test("it writes there when it read nothing closed, and when everybody who can open the task may open it", async () => {
  const w = world();
  const open = await w.task(true);
  await note(w, open);
  const shut = await w.task(false);
  w.read();
  await note(w, shut);
  assert.equal(w.kept(shut), 1);
});

test("a person writes what they like", async () => {
  const w = world();
  const id = await w.task(true);
  w.read();
  await w.h.call("tasks.update", { taskId: id, summary: "Walk away at 310k" }, as(alice));
});

test("while nobody can say who is in the company, an agent that read something closed writes nothing", async () => {
  const w = world({ everyone: () => { throw new Error("being read again"); } });
  const id = await w.task(false);
  w.read();
  await assert.rejects(note(w, id), refused);
});

test("from a new chat, an agent does not give the task to somebody who may not open what its words were made from", async () => {
  const w = world();
  const id = await w.task(false);
  w.read();
  await note(w, id);
  await assert.rejects(give(w, id, bob, w.agent("thr_new")), refused);
  await assert.rejects(give(w, id, support, w.agent("thr_new")), refused, "a group nobody can list");
  await assert.rejects(w.h.call("tasks.followers.add", { taskId: id, follower: bob.id }, w.agent("thr_new")), refused);
  await give(w, id, cara, w.agent("thr_new"));
});

test("a person hands that same task to whom they like", async () => {
  const w = world();
  const id = await w.task(false);
  w.read();
  await note(w, id);
  await give(w, id, bob, as(alice));
});

test("a change that fails for another reason leaves nothing behind", async () => {
  const w = world();
  const id = await w.task(false);
  w.read();
  await assert.rejects(w.h.call("tasks.update", { taskId: id, summary: "Walk away at 310k", expectedVersion: 99 }, w.agent()));
  assert.equal(w.kept(id), 0);
});

test("a plan is asked about like a single task", async () => {
  const w = world();
  w.read();
  const plan = (to: Assignee) =>
    w.h.call("tasks.plan", { idempotencyKey: `plan_${to.id}`, parent: { title: "Close the deal" }, children: [{ key: "a", title: "Walk away at 310k", assigned: to }] }, w.agent());
  await assert.rejects(plan(bob), refused);
  const made = await plan(cara);
  assert.equal(w.kept(made.children[0].taskId), 1);
});

test("a new task remembers what it was made from", async () => {
  const w = world();
  w.read();
  const { task } = await w.h.call("tasks.create", newTask({ assigned: bot }), w.agent());
  assert.equal(w.kept(task.id), 1);
  await assert.rejects(give(w, task.id, bob, w.agent("thr_new")), refused);
});

const own = (w: World, more: object = {}, who = w.agent()) => w.h.call("tasks.create", newTask({ assigned: alice, ...more }), who);

test("what a task was made from can be asked, with what the tasks under it were made from", async () => {
  const w = world();
  const over = await w.task(false);
  const under = (await w.h.call("tasks.create", newTask({ assigned: bot, parentTaskId: over }), as(alice))).task.id as string;
  w.alsoShut.add(under);
  const from = () => hostCalls["tasks.words_from"](w.h.ctxFor("tasks.get", as(alice)), { taskIds: [over] });
  assert.deepEqual(from(), []);
  w.read();
  await note(w, under);
  assert.deepEqual(from().map((r) => [r.type, r.id, r.person]), [["record", "rec_h", alice.id]]);
});

test("a task made after something closed was read stays with its chat, whatever source the agent names", async () => {
  const w = world();
  const clean = await own(w);
  assert.notEqual(clean.task.source?.kind, "chat", "a clean one is an ordinary task");
  w.read();
  for (const source of [undefined, { kind: "chat", id: "thr_hall" }, { kind: "run", id: "run_other" }, { kind: "manual", id: "x" }])
    assert.deepEqual((await own(w, source ? { source } : {})).task.source, { kind: "chat", id: w.agent().thread });
});

test("it is not made in a chat somebody can open who may not open what was read", async () => {
  const w = world();
  w.read();
  await own(w);
  w.inChat.add(bob.id);
  await assert.rejects(own(w), refused);
  w.h.callee("threads.get", () => { throw new Error("not now"); });
  w.inChat.delete(bob.id);
  await assert.rejects(own(w), refused, "who reads the chat is not known");
});

test("nobody who may not open what was read is put on a new task, or finds it in their project", async () => {
  const w = world();
  w.read();
  for (const slots of [{ assigned: bob }, { reviewer: bob }, { approver: bob }, { recordId: "rec_open" }, { fields: { project: "rec_open" } }]) await assert.rejects(own(w, slots), refused, JSON.stringify(slots));
  const { task } = await own(w);
  await assert.rejects(w.h.call("tasks.links.add", { taskId: task.id, recordId: "rec_open" }, w.agent("thr_new")), refused, "nor moved there later");
});

test("every action is asked about unless it is named as one without words, and every name is a real action", () => {
  const all = new Set(Object.keys(handlers));
  assert.deepEqual([...NO_WORDS, ...ASK_THEMSELVES].filter((c) => !all.has(c)), []);
  const asked = [...all].filter((c) => !NO_WORDS.has(c) && !ASK_THEMSELVES.has(c)).sort();
  for (const c of ["tasks.act", "tasks.ask", "tasks.assign", "tasks.block", "tasks.delegate", "tasks.escalate", "tasks.followers.add", "tasks.links.add", "tasks.submit", "tasks.update", "tasks.working_notes.set"])
    assert.ok(asked.includes(c), `${c} carries words or people`);
});

test("sharing it is a no for who may not open what it was made from, and for somebody nobody can name", async () => {
  const w = world();
  const clean = (await own(w)).task.id as string;
  w.read();
  const closed = (await own(w)).task.id as string;
  const shut = (taskIds: string[], to: { kind: string; id: string } | null, asker = alice.id) =>
    wordsShut(w.h.ctxFor("tasks.get", w.agent("thr_new")), { taskIds, to: to && [to], place: "thr_new", agent: bot.id, asker });
  assert.equal(await shut([closed], bob), "ask", "Alice may open it herself, so she can say yes");
  assert.equal(await shut([closed], null), "ask");
  assert.equal(await shut([closed], cara), "open");
  assert.equal(await shut([clean], bob), "open");
  assert.equal(await shut([clean, closed], bob), "ask", "one such task in a project is enough");
  assert.equal(await shut([closed], null, bob.id), "shut", "Bob may not open it, so his yes gives nothing away");
});

test("the question can name the tasks that go along, and only those; a title the person may not open is left out", async () => {
  const w = world();
  const clean = (await own(w)).task.id as string;
  w.read();
  const closed = (await own(w)).task.id as string;
  const along = (to: { kind: string; id: string } | null, who = as(alice)) => wordsAlong(w.h.ctxFor("tasks.get", who), { taskIds: [clean, closed], to: to && [to] });
  const [one, ...more] = await along(bob);
  assert.equal(more.length, 0);
  assert.equal(one?.id, closed);
  assert.equal(typeof one?.title, "string");
  assert.deepEqual(one?.from, [`record/rec_h/${alice.id}`]);
  assert.deepEqual(await along(cara), [], "she may open all of it");
  assert.equal((await along(null)).length, 1, "nobody can say who gets it");
  w.alsoShut.add(closed);
  assert.equal((await along(null, as(bob)))[0]?.title, null);
});

test("every way to open a task through access is seen, and closing it again is not one", () => {
  const resource = { type: "task", id: "tsk_1" };
  assert.deepEqual(taskShared("access.share", { resource, subject: bob }), { type: "task", id: "tsk_1", to: [{ kind: bob.kind, id: bob.id }] });
  assert.deepEqual(taskShared("access.new_way", { resource }), { type: "task", id: "tsk_1", to: null });
  assert.equal(taskShared("access.unshare", { resource, subject: bob }), null);
  assert.equal(taskShared("access.request", { resource, subject: bob }), null, "asking for access opens nothing");
});

test("opening a place that can hold tasks is seen too: a record, a project, a chat", () => {
  const record = { type: "record", id: "rec_1" };
  const to = [{ kind: "person", id: "usr_bob" }];
  assert.deepEqual(taskShared("access.share", { resource: record, subject: to[0] }), { ...record, to });
  assert.deepEqual(taskShared("access.audience_set", { resource: record, audience: "space" }), { ...record, to: null });
  assert.equal(taskShared("access.audience_set", { resource: record, audience: "added" }), null, "that closes it");
  assert.deepEqual(taskShared("projects.members.set", { projectId: "prj_1", principal: "usr_bob" }), { type: "project", id: "prj_1", to });
  assert.deepEqual(taskShared("threads.members.add", { threadId: "thr_1", personId: "usr_bob" }), { type: "thread", id: "thr_1", to });
  assert.deepEqual(taskShared("channels.members.add", { channelId: "chn_1", personIds: ["usr_bob"] }), { type: "channel", id: "chn_1", to });
});

test("an agent from outside works in no chat, and what it read goes along with its words all the same", async () => {
  const w = world();
  const place = outsidePlace(alice.id);
  const out = { id: bot.id, kind: "agent" as const, actingFor: alice.id, readIn: place };
  const make = (title: string, more: object = {}) => w.h.call("tasks.create", newTask({ title, ...more }), out);
  /** refused, and the refusal says that Alice can say yes */
  const hersToGive = (e: unknown): boolean => refused(e) && /"mayAsk":true/.test(JSON.stringify(e));
  await make("Clean");
  noteRead({ thread: place, agent: bot.id, asker: alice.id, resource: { type: "record", id: "rec_h" } });
  await assert.rejects(make("Filed nowhere"), hersToGive, "everybody could open it");
  await assert.rejects(make("For Bob", { assigned: bob }), hersToGive);
  takeReads(place, bot.id, alice.id);
});

// ---- an agent in a chat: one card for the person it works for ----
const hers = (e: unknown): boolean => refused(e) && /"mayAsk":true/.test(JSON.stringify(e));
const notHers = (e: unknown): boolean => refused(e) && !/mayAsk/.test(JSON.stringify(e));
const forBob = (w: World, more: object = {}, who: object = {}) => w.h.call("tasks.create", newTask({ title: "Repaint the meeting room", assigned: bob, ...more }), { ...w.agent(), ...who } as never);

test("in a chat where its person is alone, a task for a colleague is refused in a way that person can allow", async () => {
  const w = world({ alone: true });
  w.read();
  await assert.rejects(forBob(w), hers);
});

test("no card is offered in a chat with others, for a task filed somewhere, or for one given to a role", async () => {
  const group = world();
  group.read();
  await assert.rejects(forBob(group), notHers);
  const w = world({ alone: true });
  w.read();
  await assert.rejects(forBob(w, { recordId: "rec_open" }), notHers);
  await assert.rejects(forBob(w, { assigned: support }), notHers);
});

test("her yes makes that task; nobody else\u0027s does, and not once she may no longer open what was read", async () => {
  const w = world({ alone: true });
  w.read();
  await assert.rejects(forBob(w, {}, { yesToWords: bob.id }), refused);
  const made = await forBob(w, {}, { yesToWords: alice.id });
  assert.equal(w.kept(made.task.id as string), 1, "the task remembers what it was made from");
  await assert.rejects(forBob(w, { title: "Paint it again" }), hers, "the yes was for one task");
  const shut = world({ alone: true });
  noteRead({ thread: `thr_words${n}`, agent: bot.id, asker: alice.id, resource: { type: "record", id: "rec_x", opened: true } as never });
  shut.alsoShutTo.set("rec_x", alice.id);
  await assert.rejects(forBob(shut, {}, { yesToWords: alice.id }), refused);
});

// The call a yes runs is made as the person, with no `actingFor`: who wrote the words and in which chat come along with the yes.
const pressed = (w: World) => w.h.call("tasks.create", newTask({ title: "Repaint the meeting room", assigned: bob }), { ...as(alice), thread: w.agent().thread, yesToWords: alice.id, wordsBy: bot.id } as never);

test("the task her yes makes stays with that chat and remembers what it was made from", async () => {
  const w = world({ alone: true });
  w.read();
  const made = await pressed(w);
  assert.deepEqual(made.task.source, { kind: "chat", id: w.agent().thread });
  assert.equal(w.kept(made.task.id as string), 1);
});

test("her yes makes nothing once she may no longer open what the words came from, or when that is no longer known", async () => {
  const shut = world({ alone: true });
  noteRead({ thread: shut.agent().thread!, agent: bot.id, asker: alice.id, resource: { type: "record", id: "rec_x", opened: true } as never });
  shut.alsoShutTo.set("rec_x", alice.id);
  await assert.rejects(pressed(shut), refused);
  await assert.rejects(pressed(world({ alone: true })), refused);
});

// ---- a step of an automation, with words an agent wrote ----
const byStep = { ...as(alice), stepRead: [{ person: alice.id, reads: [{ type: "record", id: "rec_h" }] }] };
const fromRun = { source: { kind: "run", id: "run_1" } };
/** `runOpen` says whether Bob can open the run the task comes from. */
const stepWorld = (runOpen: boolean): World => {
  const w = world();
  if (!runOpen) w.alsoShut.add("run_1");
  return w;
};

test("a step makes no task for somebody who may not open what the agent behind it had read", async () => {
  for (const slots of [{ assigned: bob }, { assigned: cara, reviewer: bob }, { assigned: support }]) {
    const w = stepWorld(false);
    await assert.rejects(w.h.call("tasks.create", newTask({ ...slots, ...fromRun }), byStep as never), refused, JSON.stringify(slots));
    assert.equal(w.h.db.all("SELECT id FROM tasks_meta").length, 0);
  }
});

test("nor one that somebody else could open through its run or the place it is filed in", async () => {
  await assert.rejects(stepWorld(true).h.call("tasks.create", newTask({ assigned: cara, ...fromRun }), byStep as never), refused);
  await assert.rejects(stepWorld(false).h.call("tasks.create", newTask({ assigned: cara, recordId: "rec_open", ...fromRun }), byStep as never), refused);
  await assert.rejects(stepWorld(false).h.call("tasks.create", newTask({ assigned: cara }), byStep as never), refused, "neither a run nor a place");
});

test("it makes the task when everybody who gets it may open that, and the task remembers what it was made from", async () => {
  const w = stepWorld(false);
  const id = (await w.h.call("tasks.create", newTask({ assigned: cara, ...fromRun }), byStep as never)).task.id as string;
  assert.equal(w.kept(id), 1);
  w.alsoShut.add(id);
  await assert.rejects(give(w, id, bob, w.agent("thr_new")), refused, "an agent hands it on later");
  await give(w, id, bob, as(alice));
});

test("a step nobody read anything closed for makes its task for anyone", async () => {
  const w = stepWorld(true);
  const id = (await w.h.call("tasks.create", newTask({ assigned: bob, ...fromRun }), as(alice))).task.id as string;
  assert.equal(w.kept(id), 0);
});

test("asked beforehand, the answer is what the action does: no question is put to a person whose yes would be refused", async () => {
  const words = "Walk away at 310k";
  const slots = (to: Assignee) => ({ title: words, assigned: to });
  const calls: Array<[string, (id: string, to: Assignee) => Record<string, unknown>]> = [
    ["tasks.create", (_id, to) => newTask(slots(to))],
    ["tasks.plan", (_id, to) => ({ idempotencyKey: `plan_${++n}`, parent: { title: "Close the deal" }, children: [{ key: "a", ...slots(to) }] })],
    ["tasks.assign", (id, to) => ({ taskId: id, slot: "reviewer", to })],
    ["tasks.followers.add", (id, to) => ({ taskId: id, follower: to.id })],
    ["tasks.update", (id) => ({ taskId: id, summary: words })],
  ];
  for (const [cap, input] of calls)
    for (const [to, hasRead] of [[bob, true], [cara, true], [bob, false]] as const) {
      const w = world();
      // Bob can open the task where he is the one it would go to in a change of its words
      const id = await w.task(cap === "tasks.update" && to === bob);
      if (hasRead) w.read();
      const [who, i] = [w.agent(), input(id, to)];
      const tasks = (): unknown => w.h.db.all("SELECT * FROM tasks_core ORDER BY id");
      const before = JSON.stringify(tasks());
      const said = await wouldRefuse(w.h.ctxFor("tasks.get", as(alice)), { cap, input: i, place: who.thread, thread: who.thread, agent: bot.id, asker: alice.id });
      assert.equal(JSON.stringify(tasks()), before, `${cap}: asking changes nothing`);
      const did = await w.h.call(cap, i, who).then(() => false, (e: unknown) => refused(e) || assert.fail(`${cap}: ${JSON.stringify(e)}`));
      assert.equal(said, did, `${cap} for ${to.id}`);
      assert.equal(did, to === bob && hasRead, `${cap} for ${to.id}`);
    }
});

/** A record whose field "pay" can be hidden from people. Asked the way the server asks: did the agent know a field that this person does not see? */
function payHidden(t: { after(f: () => void): void }) {
  const from = new Set<string>();
  const hides = (p: string): string[] => (from.has(p) ? ["pay"] : []);
  keepReadsIn(null, null, { unseenBy: hides, seesAll: () => true });
  t.after(() => keepReadsIn(null));
  const nothingMissing = (people: readonly string[], r: { type: string; id: string | null; unseen?: Readonly<Record<string, readonly string[]>> }, askers: readonly string[]): boolean =>
    askers.some((a) => (r.unseen?.[a] ?? hides(a)).includes("pay")) || !people.some((p) => from.has(p));
  return { from, nothingMissing };
}

test("a field that Alice and Bob both lose later is still one the agent knew when it wrote on the task", async (t) => {
  for (const [when, then, words, chats] of [
    ["both saw it", [], "closed", "one chat"],
    ["Alice did not see it", [alice.id], "open", "one chat"],
    ["Alice saw it one of the two times", [alice.id, null], "closed", "one chat"],
    // the second chat knows nothing of the first: only the task still does
    ["Alice saw it the first time, in another chat", [null, alice.id], "closed", "two chats"],
    ["Alice saw it neither time, in two chats", [alice.id, alice.id], "open", "two chats"],
  ] as const) {
    const { from, nothingMissing } = payHidden(t);
    const w = world({ nothingMissing });
    const id = await w.task(false);
    for (const [i, hidden] of (then.length === 0 ? [null] : then).entries()) {
      const thread = `${w.agent().thread}${chats === "two chats" ? `_${i}` : ""}`;
      from.clear();
      if (hidden) from.add(hidden);
      noteRead({ thread, agent: bot.id, asker: alice.id, resource: { type: "record", id: "rec_pay" } });
      await note(w, id, thread);
    }
    for (const p of [alice.id, bob.id]) from.add(p);
    const handed = give(w, id, bob, w.agent("thr_new"));
    if (words === "open") await handed;
    else await assert.rejects(handed, refused, when);
  }
});
