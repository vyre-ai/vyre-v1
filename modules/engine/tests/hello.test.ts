// A new agent speaks first (engine.hello): only the person who made it asks, once, and that one turn can talk and use no tool. A message sent while it speaks is not read into it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostSeams } from "../impl.ts";
import { ensureRuntime, wakeAfterUnblock } from "../runtime.ts";
import { harness } from "../fixtures/harness.ts";
import { gate, until } from "../../../agent/src/turn-engine/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";
import type { EngineCtx } from "../projections.ts";
import type { EngineHostSeam } from "../runtime.ts";

const THREAD = "thr_new";
const THREADS = [
  { threadId: THREAD, kind: "chat", starter: "usr_dana", agents: [{ agentId: "agt_new", mode: "lead" as const }] },
];
// the block in the middle is what a command-line engine says when it used something of its own: the one moment a waiting message could be read into this turn
const say: DriverEvent[] = [{ type: "text", text: "Hello." }, { type: "block", kind: "tool_call", payload: { id: "c1", name: "shell" } }, { type: "done" }];

function setup(beforeEvent?: (index: number) => Promise<void>) {
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say, ...(beforeEvent ? { beforeEvent } : {}) });
  const as = (principal: EngineCtx["principal"]): EngineCtx => ({
    ...h.ctx,
    principal,
    async call(cap, input) {
      if ((cap as string) === "agents.get") return { agent: { agentId: "agt_new", ownerId: "usr_dana" } } as never;
      if ((cap as string) === "threads.main") return { thread: { threadId: THREAD } } as never;
      return h.ctx.call(cap, input);
    },
  });
  hostSeams.setEngineHost({
    holder: "host:spc_enginetest",
    openSession: p.openSession,
    now: () => 1_760_000_000_000,
    async call(cap: string, input: unknown) {
      if (cap === "engine.turn.record") return handlers[cap]!(h.server as never, input as never);
      if (cap === "engine.account.resolve")
        return { accountRef: "#Dana_Anthropic", payer: "usr_dana", reason: "starter", allowed: true, itemId: "vit_aaaaaaaaaaaa" };
      if (cap === "engine.accounts.list")
        return { accounts: [{ ref: "#Dana_Anthropic", driver: "claude_code", kind: "subscription", status: "ok" }] };
      if (cap === "agents.status") return { status: "awake" };
      return { block: null, notes: [], ran: 0 };
    },
  } as unknown as EngineHostSeam);
  const owner = as({ kind: "person", id: "usr_dana" });
  const hello = (ctx: EngineCtx = owner) => handlers["engine.hello"]!(ctx as never, { agentId: "agt_new" } as never);
  return { h, p, as, owner, hello };
}

test("the person who made it gets one turn with no tools, told what to say, and a second press adds none", async () => {
  const { p, owner, hello } = setup();
  const engine = (await ensureRuntime(owner))!;
  assert.deepEqual(await hello(), { threadId: THREAD });
  await engine.idle(THREAD);
  assert.deepEqual(await hello(), { threadId: THREAD });
  await engine.idle(THREAD);
  assert.equal(p.specs.length, 1);
  assert.equal(p.specs[0]!.tools, "none");
  assert.equal(p.specs[0]!.talk, true);
  assert.match(p.sessions[0]!.inputs[0]!.notice ?? "", /You have no tools/);
});

test("nobody else can make a new agent speak: not another person, not the agent", async () => {
  const { p, as, owner, hello } = setup();
  await ensureRuntime(owner);
  await assert.rejects(hello(as({ kind: "person", id: "usr_lee" })) as Promise<unknown>);
  await assert.rejects(hello(as({ kind: "agent", id: "agt_new" } as EngineCtx["principal"])) as Promise<unknown>);
  assert.equal(p.specs.length, 0);
});

test("what the person writes while it says hello is answered in a turn of its own, with tools", async () => {
  const hold = gate();
  let speaking = false;
  const { p, owner, hello } = setup(async (index) => {
    // held before the block: the message arrives, then the turn reaches the moment it could take it in
    if (index !== 1 || speaking) return;
    speaking = true;
    await hold.wait;
  });
  const engine = (await ensureRuntime(owner))!;
  await hello();
  await until(() => speaking);
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "send the report" });
  hold.open();
  await engine.idle(THREAD);
  assert.equal(p.specs.length, 2);
  assert.equal(p.specs[1]!.tools, undefined);
  assert.equal(p.sends(), 2);
  assert.equal(p.sessions[0]!.injected.length, 0);
});

// the AI company is down on the first try, so the hello fails
function downOnce() {
  let down = true;
  return async () => {
    if (!down) return;
    down = false;
    throw new Error("the AI company is down");
  };
}

test("trying a failed hello again is still the hello: no tools", async () => {
  const { h, p, owner, hello } = setup(downOnce());
  const engine = (await ensureRuntime(owner))!;
  await hello();
  await engine.idle(THREAD);
  await until(() => h.rows("SELECT 1 FROM engine_turns WHERE state = 'failed'").length === 1);
  const failed = h.rows("SELECT turn_id FROM engine_turns WHERE state = 'failed'")[0]!;
  await handlers["engine.turn.retry"]!(owner as never, { turnId: failed["turn_id"] } as never);
  await (await ensureRuntime(owner))!.idle(THREAD);
  assert.equal(p.specs.at(-1)!.tools, "none");
  assert.match(p.sessions.at(-1)!.inputs[0]!.notice ?? "", /You have no tools/);
});

test("connecting an AI account brings back the hello while it is still owed, and an ordinary turn after", async () => {
  const { h, p, owner, hello } = setup(downOnce());
  const engine = (await ensureRuntime(owner))!;
  await hello();
  await engine.idle(THREAD);
  const unblock = async (taskId: string) => {
    owner.db.run("INSERT INTO engine_unblock (task_id, thread_id, agent_id, asker, at) VALUES (?, ?, ?, ?, ?)", taskId, THREAD, "agt_new", "usr_dana", 1);
    assert.equal(await wakeAfterUnblock(owner, taskId), true);
    await engine.idle(THREAD);
    await until(() => h.rows("SELECT 1 FROM engine_turns WHERE state = 'completed'").length > 0);
    return p.specs.at(-1)!.tools;
  };
  assert.equal(await unblock("tsk_one"), "none");
  assert.equal(await unblock("tsk_two"), undefined);
});
