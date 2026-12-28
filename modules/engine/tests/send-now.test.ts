// Send now and Move to background (engine.move_to_background): what one press does to a turn that waits for a command, one that only writes, and one a guest may not touch.
import test from "node:test";
import assert from "node:assert/strict";
import { interrupt, moveToBackground } from "../handlers/control.ts";
import { harness, assertEventsConform, contractErrors } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { gate, until } from "../../../agent/src/turn-engine/harness.ts";
import { commandsRunning, runMovable } from "../../../agent/src/tools/left-running.ts";
import type { EngineCtx } from "../projections.ts";

const DANA = { kind: "person" as const, id: "usr_dana" };
const INTAKE = "agt_intake";
let chats = 0;

/** One agent on a turn for Dana. `command`: it waits for a long command; without, it is only writing. */
async function world(command: boolean) {
  const THREAD = `thr_sendnow${++chats}`;
  const agents = [{ agentId: INTAKE, mode: "lead" as const, model: "claude-sonnet-5-5" }];
  const h = harness({ threads: [{ threadId: THREAD, kind: "chat", starter: DANA.id, agents }] });
  const ends = gate();
  const writing = gate();
  let started = 0;
  const p = scriptedProvider({
    script: command
      ? [{ type: "tool_call", id: "c1", name: "terminal_run", input: { command: "npm run build" } }, { type: "text", text: "Done." }, { type: "done" }]
      : [{ type: "text", text: "Done." }, { type: "done" }],
    beforeEvent: async (i) => {
      if (!command && i === 0 && started++ === 0) await writing.wait;
    },
  });
  let ended = 0;
  const port = { graceMs: 5, begin: async () => ({ runId: "run_node1" }), end: async () => void ended++ };
  const engine = h.runtime({
    openSession: p.openSession,
    schedule: () => () => {},
    callTool: (async (call: { name: string }) => {
      const tool = { thread: { threadId: THREAD }, agentId: INTAKE, asker: DANA.id } as never;
      const ran = await runMovable(port as never, tool, call as never, async () => {
        await ends.wait;
        return { status: "ok", output: { exitCode: 0 }, traceId: "t" } as never;
      });
      return { ok: true, content: "left" in ran ? ran.left : "ended" };
    }) as never,
  });
  engine.openThread({ id: THREAD, kind: "chat", starter: DANA.id, agents: agents.map(({ agentId, ...a }) => ({ id: agentId, ...a })) });
  engine.receive({ threadId: THREAD, author: DANA, body: "build it" });
  await until(() => (command ? commandsRunning(THREAD) === 1 : engine.turns(THREAD).some((t) => t.state === "running") && started === 1));
  const wait = (body: string): string => {
    engine.receive({ threadId: THREAD, author: DANA, body });
    const id = engine.queue(THREAD).at(-1)?.messageId;
    assert.ok(id, "the message waits");
    return id;
  };
  const as = (who: string, guest: boolean): EngineCtx => {
    h.setManager(!guest);
    return { ...h.ctx, principal: { kind: "person", id: who } };
  };
  const over = async (): Promise<void> => {
    ends.open();
    writing.open();
    await engine.idle(THREAD);
    assert.deepEqual(assertEventsConform(h), []);
  };
  return { THREAD, h, p, engine, wait, as, over, ended: () => ended };
}

test("Send now while a command runs: the command goes on and the message is read in the same turn", async () => {
  const w = await world(true);
  const messageId = w.wait("use the new plan");
  const out = await moveToBackground(w.as(DANA.id, false), { threadId: w.THREAD, messageId });
  assert.deepEqual(out, { how: "moved", moved: 1 });
  assert.deepEqual(contractErrors("engine.move_to_background", "out", out), []);
  await w.engine.idle(w.THREAD);
  assert.equal(w.ended(), 0, "the command still runs");
  assert.deepEqual(w.p.sessions.flatMap((s) => s.injected.map((m) => m.body)), ["use the new plan"]);
  assert.deepEqual(w.engine.turns(w.THREAD).map((t) => t.state), ["completed"], "one turn, not cut");
  assert.equal(w.h.named("turn.cancelled").length, 0);
  await w.over();
});

test("Move to background lets a message that waited be read next, and the command keeps running", async () => {
  const w = await world(true);
  w.wait("use the new plan");
  assert.deepEqual(await moveToBackground(w.as(DANA.id, false), { threadId: w.THREAD }), { how: "moved", moved: 1 });
  await w.engine.idle(w.THREAD);
  assert.equal(w.ended(), 0, "the command still runs");
  assert.deepEqual(w.p.sessions.flatMap((s) => s.injected.map((m) => m.body)), ["use the new plan"]);
  assert.deepEqual(w.engine.turns(w.THREAD).map((t) => t.state), ["completed"], "one turn, not cut");
  await w.over();
});

test("Move to background without a message: the agent goes on, and pressing again moves nothing twice", async () => {
  const w = await world(true);
  const press = () => moveToBackground(w.as(DANA.id, false), { threadId: w.THREAD });
  const [a, b] = await Promise.all([press(), press()]);
  assert.equal(a.how, "moved");
  assert.equal(b.how, "moved", "the same command, the same row");
  await w.engine.idle(w.THREAD);
  assert.deepEqual(await press(), { how: "nothing", moved: 0 });
  await w.over();
  await until(() => w.ended() === 1);
});

test("Send now while the agent only writes: it is cut and answers the message next, and the cut is not a Stop", async () => {
  const w = await world(false);
  const messageId = w.wait("use the new plan");
  assert.deepEqual(await moveToBackground(w.as(DANA.id, false), { threadId: w.THREAD, messageId }), { how: "cut_in", moved: 0 });
  await w.over();
  assert.deepEqual(w.engine.turns(w.THREAD).map((t) => t.state), ["cancelled", "completed"]);
  const cut = w.h.named("turn.cancelled");
  assert.equal(cut.length, 1);
  assert.equal(cut[0]?.payload["pressed"], undefined, "a pressed cut would end the background work too");
});

test("Stop and send stays a Stop: its cut is a pressed one", async () => {
  const w = await world(false);
  const messageId = w.wait("use the new plan");
  assert.deepEqual(await interrupt(w.as(DANA.id, false), { threadId: w.THREAD, messageId }), { queued: true });
  assert.equal(w.h.named("turn.cancelled")[0]?.payload["pressed"], true);
  await w.over();
});

test("a guest moves nothing of a turn somebody else asked for", async () => {
  const w = await world(true);
  assert.deepEqual(await moveToBackground(w.as("usr_gus", true), { threadId: w.THREAD }), { how: "nothing", moved: 0 });
  assert.equal(commandsRunning(w.THREAD), 1, "the agent still waits for it");
  await w.over();
});
