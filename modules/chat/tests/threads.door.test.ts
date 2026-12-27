// A chat's reach at the door (R-3): a thread of a project that is open to the project lives under the project; a thread narrowed to some people stays under the Space, closed, with a grant of its own for each seated person.
// Every change of reach, project or seats tells the door, in the same call, and a change the door cannot take is not kept.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addAgent, addMember, ensure, insertThread, membersOf, threadBy } from "../projections.ts";
import { syncAllDoors, syncDoor } from "../handlers/reach-door.ts";
import { DANA, INTAKE, LEO, MAYA, REVIEWER, SPACE, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `k${++n}`;
const PRJ = "prj_alpha";
const BOB = "usr_bob";

function world(share?: () => unknown) {
  const hn: Harness = harness({
    calls: {
      "access.principals.get": () => ({ principal: { kind: "person", status: "active" } }),
      "files.resolve": () => ({ kind: "none" }),
      // the host runs it as a call of its own, made by this same capability
      "chat.handoff": (i) => h["chat.handoff"]!({ ...hn.ctx, callerModule: "chat", callerCap: "chat.handoff" } as Harness["ctx"], i),
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [DANA, MAYA, LEO, BOB].map((p) => ({ principal: p, role: "member", kind: "person" })) }),
      ...(share ? { "access.reach_grant": share } : {}),
    },
  });
  return hn;
}
type Call = { cap: string; input: { threadId: string; give?: string[]; revoke?: string[] } };
const door = (hn: Harness): Call[] => hn.callLog.filter((c) => c.cap === "access.reach_grant") as unknown as Call[];
const homes = (hn: Harness): Array<[string, unknown]> => hn.named("thread.updated").filter((e) => e.payload["home"] !== undefined).map((e) => [e.subject, e.payload["home"]]);
const who = (hn: Harness, key: "give" | "revoke"): string[] => door(hn).flatMap((c) => c.input[key] ?? []).sort();
async function open(hn: Harness) {
  return (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], projectId: PRJ, idempotencyKey: k() })).thread.threadId as string;
}

test("a thread started open in a project says it lives in the project, in its birth and in the door's account of it; nothing is granted", async () => {
  const hn = world();
  const id = await open(hn);
  assert.deepEqual(hn.named("thread.started")[0]!.payload["reach"], "project");
  assert.deepEqual(hn.named("thread.started")[0]!.payload["projectId"], PRJ);
  assert.deepEqual(homes(hn), [[id, PRJ]]);
  assert.deepEqual(door(hn), []);
});

test("narrowing a thread moves it to the Space, closed, and gives each seated person (not the owner) a grant of their own, tagged with the thread", async () => {
  const hn = world();
  const id = await open(hn);
  hn.clear();
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  assert.deepEqual(homes(hn), [[id, SPACE]], "it leaves the project");
  assert.deepEqual(door(hn).map((c) => c.input), [{ threadId: id, give: [MAYA], revoke: [] }], "one call, for Maya and not the owner");
});

test("changing the people takes the grant of the one who left and gives one to the one who came; saying the same thing again says nothing", async () => {
  const hn = world();
  const id = await open(hn);
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  hn.clear();
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  assert.deepEqual(door(hn), [], "the same seats");
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [LEO], idempotencyKey: k() });
  assert.deepEqual([who(hn, "revoke"), who(hn, "give")], [[MAYA], [LEO]]);
  assert.equal(door(hn).length, 1, "one call does both");
  assert.deepEqual(homes(hn), [], "it stays where it was: still the Space");
});

test("opening the thread takes every grant back and puts it under the project again", async () => {
  const hn = world();
  const id = await open(hn);
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA, LEO], idempotencyKey: k() });
  hn.clear();
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "project", idempotencyKey: k() });
  assert.deepEqual(who(hn, "revoke"), [LEO, MAYA]);
  assert.deepEqual(homes(hn), [[id, PRJ]]);
  assert.equal(hn.rows("SELECT thread FROM chat_thread_door WHERE thread = ?", id)[0]!["thread"], id, "it lives in the project, which is something to remember");
});

test("a person added to or taken out of a narrowed thread gets or loses the grant in the same call; seats of an open thread are not the door's business", async () => {
  const hn = world();
  const id = await open(hn);
  await h["threads.members.add"]!(hn.ctx, { threadId: id, personId: BOB, idempotencyKey: k() });
  assert.deepEqual(door(hn), []);
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  assert.deepEqual(who(hn, "give"), [MAYA], "Bob, who was in it, is out when it narrows to Maya");
  hn.clear();
  await h["threads.members.add"]!(hn.ctx, { threadId: id, personId: LEO, idempotencyKey: k() });
  assert.deepEqual([who(hn, "give"), who(hn, "revoke")], [[LEO], []]);
  hn.clear();
  await h["threads.members.remove"]!(hn.ctx, { threadId: id, personId: MAYA, idempotencyKey: k() });
  assert.deepEqual([who(hn, "give"), who(hn, "revoke")], [[], [MAYA]]);
});

test("a chat on its own moved into a project stays closed to it and gives its people their grants; moving out takes them back", async () => {
  const hn = world();
  const own = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() })).thread.threadId as string;
  addMember(hn.ctx, own, MAYA);
  assert.deepEqual(door(hn), [], "a chat on its own is not in a project");
  await h["threads.move"]!(hn.ctx, { threadId: own, projectId: PRJ });
  assert.equal(threadBy(hn.db, own)!.reach, "people");
  assert.deepEqual(who(hn, "give"), [MAYA]);
  assert.deepEqual(homes(hn), [], "it was under the Space and is under the Space");
  hn.clear();
  await h["threads.move"]!(hn.ctx, { threadId: own, projectId: null });
  assert.deepEqual(who(hn, "revoke"), [MAYA]);
});

test("a private thread that hangs under another chat keeps its grants when it leaves the project, and a door that lost them is put right", async () => {
  const hn = world();
  const main = await open(hn);
  const msg = (await h["chat.post"]!(hn.ctx, { threadId: main, body: "About pay", idempotencyKey: k() })).message.messageId as string;
  const id = (await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg, reach: "people", people: [MAYA], idempotencyKey: k() })).thread.threadId as string;
  if (!who(hn, "give").includes(MAYA)) await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  assert.deepEqual(who(hn, "give"), [MAYA]);
  hn.clear();
  await h["threads.move"]!(hn.ctx, { threadId: id, projectId: null });
  assert.deepEqual(door(hn), [], "Maya still reads it, so nothing is taken back");
  hn.db.run("DELETE FROM chat_thread_door WHERE thread = ?", id);
  assert.equal(await syncAllDoors(hn.ctx), 1);
  assert.deepEqual(who(hn, "give"), [MAYA]);
});

test("a thread started for some people, and what carries on from it, are closed to the project from the first moment", async () => {
  const hn = world();
  const id = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], projectId: PRJ, reach: "people", people: [MAYA], idempotencyKey: k() })).thread.threadId as string;
  assert.deepEqual(who(hn, "give"), [MAYA]);
  assert.equal(hn.named("thread.started")[0]!.payload["reach"], "people");
  const msg = (await h["chat.post"]!(hn.ctx, { threadId: id, body: "Between us", idempotencyKey: k() })).message.messageId as string;
  hn.clear();
  const next = (await h["threads.continue_from"]!(hn.ctx, { threadId: id, messageId: msg })).thread.threadId as string;
  assert.deepEqual(door(hn).map((c) => [c.input.threadId, c.input.give]), [[next, [MAYA]]]);
});

test("a backfill tells the door about the threads it narrowed or put in a project, once", async () => {
  const hn = world();
  const a = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() })).thread.threadId as string;
  addMember(hn.ctx, a, MAYA);
  const host = hn.as({ kind: "service", id: "svc_host" });
  await h["threads.assign_project"]!(host, { links: [{ pointer: 6, projectId: PRJ, threadId: a }] });
  assert.deepEqual(who(hn, "give"), [MAYA]);
  hn.clear();
  await h["threads.assign_project"]!(host, { links: [{ pointer: 6, projectId: PRJ, threadId: a }] });
  assert.deepEqual(door(hn), [], "the same backfill again says nothing more");
});

test("a channel's chat and a reply under a message keep the place the door gave them", async () => {
  const hn = world();
  ensure(hn.db);
  const ch = insertThread(hn.ctx, { kind: "channel", channelId: "chn_x", listed: false, projectId: PRJ, reach: "project" }).id;
  const reply = insertThread(hn.ctx, { kind: "thread", listed: false, projectId: PRJ, reach: "people" }).id;
  await syncDoor(hn.ctx, ch);
  await syncDoor(hn.ctx, reply);
  assert.deepEqual([homes(hn), door(hn)], [[], []]);
});

test("when the door cannot take a grant the change fails and says so: nothing is told done that is not", async () => {
  const hn = world(() => {
    throw Object.assign(new Error("not contained"), { error: { code: "permission.not_contained" } });
  });
  const id = await open(hn);
  await assert.rejects(() => h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() }), /not contained/);
  assert.equal(hn.rows("SELECT home FROM chat_thread_door WHERE thread = ?", id)[0]!["home"], PRJ, "the door was last told the project, not the Space");
});

test("a thread the door has forgotten (erased) is not an obstacle to taking a grant back", async () => {
  const hn = harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [DANA, MAYA].map((p) => ({ principal: p, role: "member", kind: "person" })) }),
      "access.reach_grant": (i) => {
        if (((i["give"] as string[] | undefined) ?? []).length > 0) return { given: 1, taken: 0 };
        throw Object.assign(new Error("gone"), { error: { code: "validation.not_found" } });
      },
    },
  });
  const id = await open(hn);
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "project", idempotencyKey: k() });
  assert.equal(hn.rows("SELECT home FROM chat_thread_door WHERE thread = ?", id)[0]!["home"], PRJ);
});

const handOn = async (hn: Harness, threadId: string) =>
  (await h["chat.handoff"]!(hn.ctx, { threadId, toAgentId: REVIEWER, note: "Please review the draft.", idempotencyKey: k() })).thread.threadId as string;

test("work handed to another agent in a project is a thread of that project, open like the one it came from", async () => {
  const hn = world();
  const main = await open(hn);
  hn.clear();
  const id = await handOn(hn, main);
  const t = threadBy(hn.db, id)!;
  assert.deepEqual([t.listed, t.projectId, t.reach, t.parentThreadId], [true, PRJ, "project", main]);
  assert.equal(t.recordId, threadBy(hn.db, main)!.recordId);
  const born = hn.named("thread.started")[0]!.payload;
  assert.deepEqual([born["projectId"], born["reach"]], [PRJ, "project"]);
  assert.deepEqual(homes(hn), [[id, PRJ]]);
  assert.deepEqual(door(hn), []);
});

test("work handed on from a thread for some people stays with exactly those people, also two steps down", async () => {
  const hn = world();
  const id = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], projectId: PRJ, reach: "people", people: [MAYA], idempotencyKey: k() })).thread.threadId as string;
  hn.clear();
  const next = await handOn(hn, id);
  const t = threadBy(hn.db, next)!;
  assert.deepEqual([t.listed, t.projectId, t.reach], [true, PRJ, "people"]);
  assert.deepEqual(membersOf(hn.db, next).filter((m) => m.startsWith("usr_")).sort(), [DANA, MAYA].sort());
  assert.deepEqual(door(hn).map((c) => [c.input.threadId, c.input.give]), [[next, [MAYA]]]);
  // a reply chain in between says nothing about its reach itself: what it hangs under decides
  const chain = insertThread(hn.ctx, { kind: "thread", starter: DANA, parentThreadId: id, listed: false });
  addAgent(hn.ctx, chain.id, { agentId: INTAKE, mode: "lead", addedBy: DANA });
  const below = threadBy(hn.db, await handOn(hn, chain.id))!;
  assert.deepEqual([below.projectId, below.reach], [PRJ, "people"]);
  assert.deepEqual(membersOf(hn.db, below.id).filter((m) => m.startsWith("usr_")).sort(), [DANA, MAYA].sort());
});

test("when the people of the thread cannot be let in, the handover leaves nothing behind", async () => {
  let shut = false;
  const hn = world(() => {
    if (shut) throw new Error("the door is shut");
    return { given: 1, taken: 0 };
  });
  const id = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], projectId: PRJ, reach: "people", people: [MAYA], idempotencyKey: k() })).thread.threadId as string;
  const count = () => [hn.rows("SELECT id FROM chat_thread").length, hn.rows("SELECT id FROM chat_message").length];
  const before = count();
  hn.clear();
  shut = true;
  await assert.rejects(() => handOn(hn, id), /the door is shut/);
  assert.deepEqual(count(), before, "no thread and no words");
  assert.deepEqual(hn.named("agent.handoff"), [], "and nobody is told to start");
  shut = false;
  await handOn(hn, id);
  assert.deepEqual(count(), [before[0]! + 1, before[1]! + 1], "asked again it is made once");
});

test("work handed on in a chat of its own stays out of the lists, as before", async () => {
  const hn = world();
  const own = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() })).thread.threadId as string;
  const t = threadBy(hn.db, await handOn(hn, own))!;
  assert.deepEqual([t.listed, t.projectId], [false, undefined]);
  assert.deepEqual(door(hn), []);
});
