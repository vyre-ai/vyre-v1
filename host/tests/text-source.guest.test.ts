// A guest is somebody from outside (kernel law 6): what they write and the name they chose count as a stranger's words. The guest as a person is not text.
import test from "node:test";
import assert from "node:assert/strict";
import { GUEST, about, agent, cap, get, guest, id, list, person, world } from "./text-source-kit.ts";

const said = (message: string, thread: string) => ({ type: "message.sent", entity: "thread", entityId: thread, payload: { messageId: message, threadId: thread } }) as never;

test("what a guest writes marks the chat of the agent that reads it, and the chat it was written in; a colleague's words do not", async () => {
  const w = world(),
    s = w.open(),
    [theirs, ours] = [id("msg", 1), id("msg", 2)];
  const post = cap("chat.post", { emits: ["message.sent"] });
  await s.begin(post, { threadId: "thr_channel1" }, s.arriving(post, guest()))!.wrote([said(theirs, "thr_channel1")], { messageId: theirs });
  assert.equal(w.marked("thr_channel1"), true, "the agents of that channel read it too");
  assert.equal(s.begin(post, { threadId: "thr_channel2" }, s.arriving(post, person())), null, "a colleague");
  await s.read(get, { messageId: theirs }, {}, agent("thr_reads01"), w.clock.t);
  await s.read(get, { messageId: ours }, {}, agent("thr_reads02"), w.clock.t);
  assert.deepEqual([w.marked("thr_reads01"), w.marked("thr_reads02")], [true, false]);
});

test("what the server makes on the way of a guest's call is the guest's too", async () => {
  const w = world(),
    s = w.open(),
    note = id("rec", 1);
  const seed = s.arriving(cap("chat.post"), guest()) as { outside?: string };
  const nested = { space: "spc_a", principal: { kind: "service", id: "svc_host" }, outside: seed.outside, depth: 1 } as never;
  await s.begin(cap("records.create"), {}, nested)!.wrote([about(note)], {});
  await s.read(get, { id: note }, {}, agent("thr_reads01"), w.clock.t);
  assert.equal(w.marked("thr_reads01"), true);
});

test("a guest who only looks, follows or marks as read says nothing: the chat stays as it was", () => {
  const s = world().open();
  for (const name of ["threads.mark_read", "threads.follow", "channels.leave"])
    assert.equal(s.begin(cap(name), { threadId: "thr_channel1" }, s.arriving(cap(name), guest())), null, name);
});

test("the name a guest chose marks the chat that is shown it; their id alone does not, and a colleague's name does not", async () => {
  const w = world(),
    s = w.open();
  const people = list("access.principals.list");
  await s.read(people, {}, { principals: [{ id: "usr_a", name: "Maya" }, { id: GUEST.id, name: GUEST.name }] }, agent("thr_names01"), w.clock.t);
  await s.read(people, {}, { lines: [`- ${GUEST.name} (guest)`], who: [GUEST.id] }, agent("thr_names02"), w.clock.t);
  await s.read(people, {}, { memberIds: ["usr_a", GUEST.id] }, agent("thr_names03"), w.clock.t);
  await s.read(people, {}, { principals: [{ id: "usr_a", name: "Maya" }] }, agent("thr_names04"), w.clock.t);
  assert.deepEqual([1, 2, 3, 4].map((n) => w.marked(`thr_names0${n}`)), [true, true, false, false]);
});

test("a guest who becomes a colleague: their name is a colleague's name, what they wrote as a guest stays a stranger's", async () => {
  const w = world(),
    s = w.open(),
    before = id("msg", 1);
  const post = cap("chat.post", { emits: ["message.sent"] });
  await s.begin(post, {}, s.arriving(post, guest()))!.wrote([said(before, "thr_channel1")], {});
  w.state.guest = "";
  await s.read(list("access.principals.list"), {}, { principals: [GUEST] }, agent("thr_later01"), w.clock.t);
  await s.read(get, { messageId: before }, {}, agent("thr_later02"), w.clock.t);
  assert.deepEqual([w.marked("thr_later01"), w.marked("thr_later02")], [false, true]);
});
