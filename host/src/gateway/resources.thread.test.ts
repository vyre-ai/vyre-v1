// A channel's thread lives in its channel (13 Nov 2026, lane f-guest): a thread made before that is moved under its channel by the first call that names it.
import test from "node:test";
import assert from "node:assert/strict";
import { channelMoveOut, createResourceRegistrar, threadHome, threadMoveInto } from "./resources.ts";

const old = { id: "thr_a", type: "thread", parent_id: "spc_x", label: 0, owner_id: "usr_o", holds: 0 } as never;

test("a thread registered under the Space moves under its channel, keeping its owner and label", () => {
  assert.deepEqual(threadMoveInto(old, "chn_a", true), {
    id: "thr_a",
    type: "thread",
    parent_id: "chn_a",
    label: 0,
    owner_id: "usr_o",
    holds: 0,
  });
});

test("nothing moves when it is not a channel's thread, the channel is unknown, or it is already there", () => {
  assert.equal(threadMoveInto(old, null, true), null);
  assert.equal(threadMoveInto(old, "chn_a", false), null);
  assert.equal(threadMoveInto({ ...(old as object), parent_id: "chn_a" } as never, "chn_a", true), null);
  assert.equal(threadMoveInto(undefined, "chn_a", true), null);
  assert.equal(threadMoveInto({ ...(old as object), type: "record" } as never, "chn_a", true), null);
});

// the table: which threads a channel's grant reaches (13 Nov 2026, lane f-guest)
const inCh = (id: string): boolean => id === "thr_main" || id === "thr_reply";
const home = (t: Partial<Parameters<typeof threadHome>[0]>) =>
  threadHome({ kind: "chat", channelId: undefined, parentThreadId: undefined, replyThread: false, ...t }, inCh);

test("a channel's chat lives in its channel, and a reply thread under a thread already in a channel lives in that thread", () => {
  assert.equal(home({ kind: "channel", channelId: "chn_a" }), "chn_a");
  assert.equal(home({ kind: "thread", parentThreadId: "thr_main", replyThread: true }), "thr_main");
  assert.equal(home({ kind: "thread", parentThreadId: "thr_reply", replyThread: true }), "thr_reply");
});

test("nothing else that hangs off or sits beside a channel is in it", () => {
  assert.equal(
    home({ kind: "thread", parentThreadId: "thr_main", replyThread: false }),
    null,
    "a handoff thread (not made by chat.thread)",
  );
  assert.equal(home({ kind: "helper", parentThreadId: "thr_main" }), null, "a helper");
  assert.equal(home({ kind: "run", parentThreadId: "thr_main" }), null, "a Run's chat");
  assert.equal(home({ kind: "chat", channelId: "chn_a" }), null, "a private chat, even one that names a channel");
  assert.equal(home({ kind: "ask", channelId: "chn_a" }), null, "an Ask pane");
  assert.equal(home({ kind: "chat" }), null, "a one-to-one, an aside, an agent's chat");
  assert.equal(
    home({ kind: "thread", parentThreadId: "thr_private", replyThread: true }),
    null,
    "a reply thread under a thread that is not in a channel",
  );
  assert.equal(home({ kind: "channel", channelId: "x; drop" }), null, "an id that is not a channel's");
});

// ---- a chat of a project (R-3): under the project when open to it, under the Space when narrowed to some people ----

test("a chat of a project lives in the project when it is open to it, and stays under the Space when it is narrowed or has no project", () => {
  assert.equal(home({ kind: "chat", projectId: "prj_a", reach: "project" }), "prj_a");
  assert.equal(home({ kind: "chat", projectId: "prj_a" }), "prj_a", "no reach says the project, as it always read");
  assert.equal(home({ kind: "chat", projectId: "prj_a", reach: "people" }), null, "narrowed: closed under the Space");
  assert.equal(home({ kind: "chat", projectId: "not a project" }), null);
  assert.equal(home({ kind: "channel", channelId: "chn_a", projectId: "prj_a" }), "chn_a", "a project's channel chat stays in its channel");
  assert.equal(home({ kind: "thread", parentThreadId: "thr_main", replyThread: true, projectId: "prj_a" }), "thr_main", "a reply stays where it was put");
  assert.equal(home({ kind: "helper", projectId: "prj_a" }), null);
  assert.equal(home({ kind: "ask", projectId: "prj_a", reach: "project" }), null, "an Ask pane is private");
});

const events = [
  { name: "thread.started", subject: { type: "thread", id: "/threadId" } },
  { name: "thread.updated", subject: { type: "thread", id: "/threadId" } },
] as never;
const known = new Map<string, { id: string; type: string; parent_id: string | null; label: number; owner_id: string; holds: number }>();
const put = (id: string, type: string, parent: string | null, owner = "usr_o") => known.set(id, { id, type, parent_id: parent, label: 0, owner_id: owner, holds: 0 });
function registrar() {
  known.clear();
  put("spc_x", "space", null);
  put("prj_a", "project", "spc_x");
  put("chn_a", "channel", "spc_x");
  return createResourceRegistrar({ events, exists: (id) => known.has(id), resource: (id) => known.get(id) });
}
const run = (r: ReturnType<typeof createResourceRegistrar>, type: string, payload: Record<string, unknown>) =>
  r.register({ cap: { name: "threads.set_reach", resource: {} } as never, input: {}, space: "spc_x", owner: "usr_o", events: [{ type, payload } as never] });

test("a chat is registered at its birth under the project, or under the Space when it is narrowed or on its own", () => {
  const r = registrar();
  assert.equal(run(r, "thread.started", { threadId: "thr_open", kind: "chat", starter: "usr_o", projectId: "prj_a", reach: "project" })[0]!.parent_id, "prj_a");
  assert.equal(run(r, "thread.started", { threadId: "thr_shut", kind: "chat", starter: "usr_o", projectId: "prj_a", reach: "people" })[0]!.parent_id, "spc_x");
  assert.equal(run(r, "thread.started", { threadId: "thr_own", kind: "chat", starter: "usr_o" })[0]!.parent_id, "spc_x");
});

test("a thread update that names a home moves the thread between its project and the Space, keeping its owner, and one that names none moves nothing", () => {
  const r = registrar();
  put("thr_a", "thread", "prj_a", "usr_dana");
  const toSpace = run(r, "thread.updated", { threadId: "thr_a", fields: ["home"], home: "spc_x" });
  assert.deepEqual(toSpace.map((x) => [x.id, x.parent_id, x.owner_id]), [["thr_a", "spc_x", "usr_dana"]]);
  put("thr_a", "thread", "spc_x", "usr_dana");
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_a", fields: ["home"], home: "prj_a" }).map((x) => x.parent_id), ["prj_a"]);
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_a", fields: ["title"] }), [], "a rename moves nothing");
  put("thr_a", "thread", "spc_x", "usr_dana");
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_a", fields: ["home"], home: "spc_x" }), [], "already there");
});

test("a thread is moved only between its project and the Space, whatever a payload says", () => {
  const r = registrar();
  put("thr_a", "thread", "prj_a");
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_a", fields: ["home"], home: "chn_a" }), [], "not into a channel");
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_a", fields: ["home"], home: "thr_other" }), []);
  put("prj_b", "project", "spc_x");
  put("rec_x", "record", "spc_x");
  assert.deepEqual(run(r, "thread.updated", { threadId: "rec_x", fields: ["home"], home: "prj_a" }), [], "only a thread");
});

test("an update that names a thread the door does not know yet registers it, as it did before moves existed", () => {
  const r = registrar();
  const rows = run(r, "thread.updated", { threadId: "thr_old", fields: ["title"] });
  assert.deepEqual(rows.map((x) => [x.id, x.type, x.parent_id]), [["thr_old", "thread", "spc_x"]]);
});

test("M-2: a thread whose reach says people is never put under a project, whatever its home says", () => {
  const r = registrar();
  put("thr_a", "thread", "spc_x");
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_a", fields: ["home"], home: "prj_a", reach: "people" }), []);
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_a", fields: ["home"], home: "prj_a", reach: "project" }).map((x) => x.parent_id), ["prj_a"]);
  put("thr_b", "thread", "prj_a");
  assert.deepEqual(run(r, "thread.updated", { threadId: "thr_b", fields: ["home"], home: "spc_x", reach: "people" }).map((x) => x.parent_id), ["spc_x"]);
});

test("a channel made from a private chat is filed under the Space, and one filed in a chat before moves there", () => {
  registrar();
  put("thr_chat", "thread", "spc_x", "usr_o");
  const made = createResourceRegistrar({
    events: [{ name: "channel.created", subject: { type: "channel", id: "/channelId" } }] as never,
    exists: (id) => known.has(id),
    resource: (id) => known.get(id),
  }).register({
    cap: { name: "threads.make_channel", resource: { type: "thread", create: true, parent: "/threadId" } } as never,
    input: { threadId: "thr_chat" },
    space: "spc_x",
    owner: "usr_o",
    events: [{ type: "channel.created", payload: { channelId: "chn_new" } } as never],
  });
  assert.deepEqual(made.map((x) => [x.id, x.parent_id, x.owner_id]), [["chn_new", "spc_x", "usr_o"]]);
  const old = { id: "chn_old", type: "channel", parent_id: "thr_chat", label: 0, owner_id: "usr_o", holds: 0 } as never;
  assert.deepEqual(channelMoveOut(old, "spc_x"), { ...(old as object), parent_id: "spc_x" });
  assert.equal(channelMoveOut({ ...(old as object), parent_id: "spc_x" } as never, "spc_x"), null, "already there");
  assert.equal(channelMoveOut(undefined, "spc_x"), null);
});
