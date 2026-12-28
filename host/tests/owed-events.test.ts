// What a chat call still has to announce survives a stop (daemon/owed-events.ts), through the real door: a call cut off before its events were in the log is made good at the next start, once, under the same ids;
// a call that finished, or failed, leaves nothing to make good.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createOwedEvents } from "../src/daemon/owed-events.ts";
import { openDb } from "../src/daemon/sqlite.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CommitBatch, CtxSeed } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import type { EventEnvelope } from "../../packages/contracts/src/envelope.ts";

const cap = (name: string, module: string): CapabilityDef =>
  ({
    name,
    module,
    v: 1,
    summary: "s",
    input: { type: "object" },
    output: { type: "object" },
    errors: [],
    resource: { type: "space" },
    permission: null,
    level: "view",
    risk: "low",
    effects: "write",
    emits: ["message.received"],
    idempotency: "natural",
    surfaces: {},
    examples: [],
  }) as unknown as CapabilityDef;

const seed: CtxSeed = {
  space: "spc_1",
  principal: { kind: "agent", id: "agt_scout" },
  actingFor: "usr_dana",
  run: "run_0123456789abcdef",
  trace: { traceId: "c".repeat(32), spanId: "d".repeat(16) },
};
/** The hooks that hand on the agent of somebody who left. */
const LEFT = ["host.hook.consumer.agents.person_left", "host.hook.consumer.agents.left_ask", "host.hook.periodic.agents.left_behind"];
type Mode = "works" | "killed" | "refused";

/** One data folder, with a log that ignores an id it has, as the real one does. Each start() is a new server over it. */
function world(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-owed-"));
  const db = openDb(path.join(dir, "modules.db"));
  t.after(() => (db.close(), fs.rmSync(dir, { recursive: true, force: true })));
  const log: EventEnvelope[] = [];
  const said: string[] = [];
  const askedBy: (string | undefined)[] = [];
  const start = (first: Mode = "works", publish?: (events: EventEnvelope[]) => void) => {
    let mode = first;
    const commits: CommitBatch[] = [];
    const owed = createOwedEvents({ db, say: (msg) => void said.push(msg) });
    const invoke = createInvoke({
      owed,
      ...(publish ? { publish } : {}),
      caps: indexCapabilities([cap("chat.post", "chat"), cap("notes.save", "notes"), cap("agents.routine.fire", "agents"), cap("agents.routine.run_now", "agents"), cap("runs.start", "runs"), cap("files.folder.create", "files"), cap("tasks.create", "tasks"), cap("forum.post", "forum"), cap("forum.reply", "forum"), ...LEFT.map((n) => cap(n, "agents")), cap("host.hook.consumer.agents.routine_ask", "agents")]),
      validateInput: () => [],
      authorize: () => ({ allow: true }) as never,
      resources: { register: (a: { callerModule?: string }) => (askedBy.push(a.callerModule), []) } as never,
      handler: () => async (ctx, i: { ids: string[]; fails?: boolean; folder?: boolean }) => {
        if (i.folder) return ctx.call("files.folder.create" as never, { ids: i.ids } as never);
        for (const id of i.ids) ctx.emit("message.received" as never, `message/${id}`, { messageId: id });
        if (i.fails) throw new Error("stopped half way");
        return {};
      },
      commit: async (b) => {
        if (mode === "killed") return new Promise(() => {});
        if (mode === "refused") throw new Error("the disk is full");
        commits.push(b);
        for (const e of b.events) if (!log.some((x) => x.id === e.id)) log.push({ ...e, seq: log.length + 1 } as EventEnvelope);
        return b.events;
      },
    });
    const replay = (exists: (id: string) => boolean = () => true, owner: string | null = "usr_owner") =>
      owed.replay({
        commit: invoke.commitEvents!,
        landed: (ids) => ids.every((id) => log.some((e) => e.id === id)),
        exists,
        spaceOwner: () => owner,
      });
    return { invoke, replay, commits, owed, now: (m: Mode) => void (mode = m) };
  };
  const rows = () => (db.all("SELECT call FROM host_owed_event") as unknown[]).length;
  /** a call the server is killed in: it never answers */
  const cutOff = async (ids: string[]) => {
    void start("killed").invoke("chat.post", { ids }, seed);
    for (let i = 0; i < 200 && rows() < ids.length; i++) await new Promise((r) => setImmediate(r));
    assert.equal(rows(), ids.length, "what it owes is saved");
  };
  return { db, log, said, start, rows, cutOff, askedBy };
}
const told = (log: EventEnvelope[]) => log.map((e) => (e.payload as { messageId: string }).messageId);

test("a call cut off before its events were in the log is made good at the next start, once, as it would have been", async (t) => {
  const w = world(t);
  await w.cutOff(["msg_1", "msg_2"]);
  assert.deepEqual(told(w.log), []);
  assert.equal(await w.start().replay(), 1);
  assert.deepEqual(told(w.log), ["msg_1", "msg_2"], "in the order they were made");
  for (const e of w.log) {
    assert.equal(e.actor, "agt_scout");
    assert.equal(e.onBehalf, "usr_dana");
    assert.equal(e.runId, seed.run);
    assert.equal(e.traceId, seed.trace!.traceId);
  }
  assert.equal(w.rows(), 0);
  assert.equal(await w.start().replay(), 0, "nothing is left for the start after that");
  assert.equal(w.log.length, 2);
});

test("a key in what was asked is not saved with it, however deep it stands, and the call is still made good", async (t) => {
  const w = world(t);
  const key = ["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_");
  void w.start("killed").invoke("chat.post", { ids: ["msg_1"], body: `use ${key} now`, parts: [{ text: key }] }, seed);
  for (let i = 0; i < 200 && w.rows() < 1; i++) await new Promise((r) => setImmediate(r));
  const { head } = w.db.all("SELECT head FROM host_owed_event")[0] as { head: string };
  assert.equal(head.includes(key), false);
  assert.deepEqual(JSON.parse(head).input, { ids: ["msg_1"], body: "use GitHub token now", parts: [{ text: "GitHub token" }] });
  assert.equal(await w.start().replay(), 1);
  assert.deepEqual(told(w.log), ["msg_1"]);
});

test("several calls are made good in the order they were made", async (t) => {
  const w = world(t);
  for (const id of ["msg_1", "msg_2", "msg_3"]) {
    void w.start("killed").invoke("chat.post", { ids: [id] }, seed);
    const want = w.rows() + 1;
    for (let i = 0; i < 200 && w.rows() < want; i++) await new Promise((r) => setImmediate(r));
  }
  assert.equal(await w.start().replay(), 3);
  assert.deepEqual(told(w.log), ["msg_1", "msg_2", "msg_3"]);
});

test("events that did reach the log are not written again", async (t) => {
  const w = world(t);
  await w.cutOff(["msg_1", "msg_2"]);
  const events = w.db.all("SELECT event FROM host_owed_event ORDER BY n") as { event: string }[];
  const envelopes = events.map((r) => JSON.parse(r.event) as { id: string; payload: unknown });
  w.log.push(...(envelopes as unknown as EventEnvelope[]));
  const up = w.start();
  assert.equal(await up.replay(), 0);
  assert.equal(up.commits.length, 0, "nothing was committed");
  assert.equal(w.rows(), 0);
});

test("when only some reached the log, the rest is added and none is there twice", async (t) => {
  const w = world(t);
  await w.cutOff(["msg_1", "msg_2"]);
  const [first] = w.db.all("SELECT event FROM host_owed_event ORDER BY n") as { event: string }[];
  w.log.push(JSON.parse(first!.event) as EventEnvelope);
  assert.equal(await w.start().replay(), 1);
  assert.deepEqual(told(w.log), ["msg_1", "msg_2"]);
});

test("a call that went well leaves nothing", async (t) => {
  const w = world(t);
  await w.start().invoke("chat.post", { ids: ["msg_1"] }, seed);
  assert.equal(w.rows(), 0);
  assert.equal(await w.start().replay(), 0);
  assert.equal(w.log.length, 1);
});

test("a call that failed announces nothing, then or later", async (t) => {
  const w = world(t);
  await assert.rejects(() => w.start().invoke("chat.post", { ids: ["msg_1"], fails: true }, seed));
  assert.equal(w.rows(), 0);
  assert.equal(await w.start().replay(), 0);
  assert.deepEqual(told(w.log), []);
});

test("a log that refused the write is asked again at the next start", async (t) => {
  const w = world(t);
  await assert.rejects(() => w.start("refused").invoke("chat.post", { ids: ["msg_1"] }, seed));
  assert.equal(w.rows(), 1);
  assert.equal(await w.start("refused").replay(), 0, "still refused: kept");
  assert.equal(w.rows(), 1);
  assert.equal(await w.start().replay(), 1);
  assert.deepEqual(told(w.log), ["msg_1"]);
});

test("a log that refused one write and works again: the sender asks once more, and the first message is told before the next", async (t) => {
  const w = world(t);
  const up = w.start("refused");
  await assert.rejects(() => up.invoke("chat.post", { ids: ["msg_1"] }, seed));
  up.now("works");
  // as chat.post answers a repeat: the message is there, so there is nothing new to tell
  await up.invoke("chat.post", { ids: [] }, seed);
  assert.deepEqual(told(w.log), ["msg_1"], "the sender was told it worked, and it did");
  await up.invoke("chat.post", { ids: ["msg_2"] }, seed);
  assert.deepEqual(told(w.log), ["msg_1", "msg_2"]);
  assert.equal(w.rows(), 0);
});

test("a log that refused the write is asked again by the server itself, slower each time, until it works", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  const w = world(t);
  const up = w.start("refused");
  await assert.rejects(() => up.invoke("chat.post", { ids: ["msg_1", "msg_2"] }, seed));
  t.mock.timers.tick(1_000);
  await settle();
  assert.deepEqual(told(w.log), [], "still refused");
  up.now("works");
  t.mock.timers.tick(1_999);
  await settle();
  assert.deepEqual(told(w.log), [], "it waits longer the second time");
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(told(w.log), ["msg_1", "msg_2"], "nobody asked for it");
  assert.equal(w.rows(), 0);
});

test("the log took one event and then failed: the second try adds the other and none is there twice", async (t) => {
  const w = world(t);
  const up = w.start("refused");
  await assert.rejects(() => up.invoke("chat.post", { ids: ["msg_1", "msg_2"] }, seed));
  const [first] = w.db.all("SELECT event FROM host_owed_event ORDER BY n") as { event: string }[];
  w.log.push(JSON.parse(first!.event) as EventEnvelope);
  up.now("works");
  await up.owed.retry();
  assert.deepEqual(told(w.log), ["msg_1", "msg_2"]);
});

test("what the second try saved is also shown live, to the screens that are open", async (t) => {
  const w = world(t);
  const live: string[] = [];
  const up = w.start("refused", (events) => void live.push(...told(events)));
  await assert.rejects(() => up.invoke("chat.post", { ids: ["msg_1"] }, seed));
  assert.deepEqual(live, []);
  up.now("works");
  await up.owed.retry();
  assert.deepEqual(live, ["msg_1"]);
});

test("two tries at the same moment, and the log refuses again after the first call: the call behind it still waits", async (t) => {
  const w = world(t);
  // the log takes the first call and is full again right after it
  const up = w.start("refused", () => up.now("refused"));
  for (const id of ["msg_1", "msg_2"]) await assert.rejects(() => up.invoke("chat.post", { ids: [id] }, seed));
  up.now("works");
  await Promise.all([up.owed.retry(), up.owed.retry()]);
  assert.deepEqual(told(w.log), ["msg_1"]);
  up.now("works");
  await up.owed.retry();
  assert.deepEqual(told(w.log), ["msg_1", "msg_2"], "nobody had to start the server again for it");
  assert.equal(w.rows(), 0);
});

test("a server that stops tries nothing any more, and the next one makes it good", async (t) => {
  const w = world(t);
  const up = w.start("refused");
  await assert.rejects(() => up.invoke("chat.post", { ids: ["msg_1"] }, seed));
  up.owed.stop();
  up.now("works");
  await up.owed.retry();
  assert.deepEqual(told(w.log), []);
  assert.equal(await w.start().replay(), 1);
  assert.deepEqual(told(w.log), ["msg_1"]);
});

test("never announced as someone who is gone", async (t) => {
  const w = world(t);
  await w.cutOff(["msg_1"]);
  assert.equal(await w.start().replay(() => false, null), 0);
  assert.equal(w.rows(), 1, "nobody to announce it as: kept, and said in the log");
  assert.ok(w.said.includes("chat.owed_events_failed"));
  assert.equal(await w.start().replay((id) => id === "usr_owner"), 1);
  assert.equal(w.log[0]!.actor, "usr_owner");
});

test("a task that was made, a post in the Forum, and a routine or a Run that was started, and not yet told of is told of at the next start, once", async (t) => {
  for (const name of ["tasks.create", "forum.post", "forum.reply", "agents.routine.fire", "agents.routine.run_now", "runs.start", "files.folder.create"]) {
    const w = world(t);
    void w.start("killed").invoke(name, { ids: ["msg_1"] }, seed);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    assert.equal(w.rows(), 1, name);
    assert.equal(await w.start().replay(), 1);
    assert.equal(w.log.length, 1);
    assert.equal(w.rows(), 0);
    assert.equal(await w.start().replay(), 0);
  }
});

test("a folder another part of Vyre asked for is told of as asked for by that part: a new agent's folder is closed by it", async (t) => {
  const w = world(t);
  void w.start("killed").invoke("notes.save", { ids: ["fld_1"], folder: true }, seed);
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  assert.equal(w.rows(), 1);
  w.askedBy.length = 0;
  assert.equal(await w.start().replay(), 1);
  assert.deepEqual(w.askedBy, ["notes"]);
});

test("what the server itself did with the agent of somebody who left is told of at the next start, once, as the server", async (t) => {
  for (const name of LEFT) {
    const w = world(t);
    void w.start("killed").invoke(name, { ids: ["msg_1"] }, { space: "spc_1", principal: { kind: "service", id: "svc_host" }, preAuth: true, origin: "hook" });
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    assert.equal(w.rows(), 1, name);
    assert.equal(await w.start().replay(() => false, null), 1, "the server is never gone");
    assert.deepEqual(told(w.log), ["msg_1"]);
    assert.equal(w.log[0]!.actor, "svc_host");
    assert.equal(await w.start().replay(), 0);
  }
});

test("other calls, and hooks that make their events again, are not kept", async (t) => {
  for (const name of ["notes.save", "host.hook.consumer.agents.routine_ask"]) {
    const w = world(t);
    void w.start("killed").invoke(name, { ids: ["msg_1"] }, seed);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    assert.equal(w.rows(), 0, name);
  }
});
