// One Space's saved queue and as many server lives on it as a test starts: for work that waits (a full AI plan, a goal's budget, a pause) and goes on by itself.
import { handlers, hostSeams, periodic } from "../impl.ts";
import { ensureRuntime } from "../runtime.ts";
import { bindEngine } from "../projections.ts";
import { harness } from "./harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import type { DriverEvent, OpenSession } from "../../../agent/src/turn-engine/types.ts";
import type { EngineHostSeam } from "../runtime.ts";

export const HOUR = 3_600_000;
export const THREAD = "thr_est";
const THREADS = [
  { threadId: THREAD, kind: "chat", starter: "usr_dana", agents: [{ agentId: "agt_intake", mode: "lead" as const }] },
];
export const answer: DriverEvent[] = [
  { type: "text", text: "Done." },
  { type: "usage", inputTokens: 10, outputTokens: 4 },
  { type: "done" },
];
export const full = (resetsAt: number): DriverEvent[] => [
  { type: "error", code: "provider.rate_limited", message: "the plan is full", resetsAt },
];
export type Block = { type: string; data: Record<string, unknown> };

/** One Space's saved data, and as many server lives on it as the test starts. `script` is asked with the number of the try, from 1. */
export function world(script: (n: number, now: number) => DriverEvent[], hold?: (n: number) => Promise<void> | void, says: Record<string, (input: never) => unknown> = {}, posting?: () => Promise<void> | void, more?: (openSession: OpenSession) => Partial<EngineHostSeam>) {
  const h = harness({ threads: THREADS });
  const posts: Array<{ body: string; blocks: Block[] }> = [];
  let tries = 0;
  let life = 0;
  const boot = async () => {
    bindEngine(null);
    const holder = `host:life${++life}`;
    const p = scriptedProvider({ script: () => script(++tries, h.clock.t), beforeEvent: () => hold?.(tries) });
    const host = {
      holder,
      openSession: p.openSession,
      now: () => h.clock.t,
      space: "spc_test",
      invoke: async () => ({ ok: true, status: 200, body: {} }),
      async call(cap: string, input: unknown) {
        if (says[cap]) return says[cap]!(input as never);
        if (cap === "chat.helpers.list") return { helpers: [] };
        if (cap === "gate.taint.mark") return {};
        if (cap === "runs.list") return { runs: [] };
        if (cap === "gate.holds.list") return { holds: [] };
        if (cap === "chat.messages.list") return { messages: [] };
        if (cap === "engine.turn.record") return handlers[cap]!(h.server as never, input as never);
        if (cap === "threads.get") return { thread: THREADS[0] };
        if (cap === "agents.status") return { status: "awake" };
        if (cap === "engine.turn.record_usage") return {};
        if (cap === "engine.spend.agent_gate") return {}; // no limit is used up
        if (cap === "engine.accounts.list")
          return { accounts: [{ ref: "#Dana", driver: "claude_code", kind: "subscription", status: "ok" }] };
        if (cap === "engine.account.resolve" && ((input as { unavailable?: string[] }).unavailable ?? []).length > 0)
          return { accountRef: null, payer: null, reason: "none", allowed: false }; // no backup account
        if (cap === "engine.account.resolve")
          return {
            accountRef: "#Dana",
            payer: "usr_dana",
            reason: "starter",
            allowed: true,
            itemId: "vit_aaaaaaaaaaaa",
          };
        throw new Error(`unexpected ${cap}`);
      },
      postAs: async (_agent: string, post: unknown) => {
        posts.push(post as (typeof posts)[number]);
        await posting?.();
        return {};
      },
      ...more?.(p.openSession),
    } as unknown as EngineHostSeam;
    hostSeams.setEngineHost(host);
    const engine = (await ensureRuntime(h.ctx))!;
    /** What the server does every five seconds. */
    const look = async (ms = 0): Promise<void> => {
      h.advance(ms);
      await periodic["engine.runtime"].run(h.ctx);
      await engine.idle(THREAD);
    };
    return { engine, p, look };
  };
  /** Any call about the chat makes the server open it. */
  const open = async (): Promise<void> => {
    await (handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never) as Promise<unknown>).catch(
      () => undefined,
    );
  };
  const ask = async (s: Awaited<ReturnType<typeof boot>>): Promise<void> => {
    await open();
    s.engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "Update the prices" });
    await s.engine.idle(THREAD);
    await until(() => h.named("turn.failed").length === 1);
  };
  const row = () => h.rows("SELECT * FROM engine_thread_queue WHERE thread_id = ? ORDER BY qseq", THREAD);
  const turns = () =>
    h.rows("SELECT turn_id, state FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", THREAD);
  const told = () => posts.flatMap((p) => p.blocks).filter((b) => b.type === "turn_status");
  const list = async () =>
    (
      (await handlers["engine.turns.list"]!(h.ctx as never, { threadId: THREAD } as never)) as {
        turns: Array<{ turnId: string; state: string; waitsUntil?: number }>;
      }
    ).turns;
  return { h, boot, open, ask, row, turns, told, list, posts, tries: () => tries };
}
