// The scene the baton tests share: a task in a chat thread, a scripted agent, and a host that records what was said.
import { harness } from "../fixtures/harness.ts";
import { onTaskEvent, onTurnEnded, sweepBaton } from "../handlers/task-baton.ts";
import type { BatonTask } from "../handlers/task-baton.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";

export const DOER = "agt_doer",
  OWNER = "usr_owner",
  MIN = 60_000;
export const task = (over: Partial<BatonTask & { blocked: boolean }> = {}): BatonTask => ({
  id: "tsk_t1",
  kind: "work",
  title: "Draft the letter",
  state: "todo",
  assigned: { kind: "agent", id: DOER },
  createdBy: OWNER,
  reviewLoops: 0,
  workingNotes: {},
  threadId: "thr_t1",
  ...over,
});
const said: DriverEvent[] = [{ type: "text", text: "I looked at it." }, { type: "done" }];

export function scene(t: BatonTask, o: { script?: readonly DriverEvent[]; leads?: boolean | "throws"; hidden?: boolean } = {}) {
  const script = o.script ?? said;
  const h = harness({
    threads: [
      {
        threadId: "thr_t1",
        kind: "thread",
        starter: "svc_host",
        agents: [
          { agentId: DOER, mode: "listen" },
          { agentId: "agt_b", mode: "listen" },
        ],
      },
    ],
  });
  const provider = scriptedProvider({ script });
  const engine = h.runtime({ openSession: provider.openSession });
  const sent: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const host = {
    call: async (cap: string, input: unknown, as?: string) => {
      const i = input as Record<string, unknown>;
      if (cap === "tasks.get") return { task: t };
      if (cap === "chat.waiting_line") {
        if (o.leads === "throws") throw new Error("closed");
        if (o.leads !== true) return { told: false };
        sent.push({ cap, input: { ...i, as } });
        return { told: true };
      }
      if (cap === "chat.post" || cap === "tasks.create") {
        sent.push({ cap, input: { ...i, as } });
        return {};
      }
      if (cap === "access.principals.get") return { principal: {} };
      if (cap === "agents.get" && as === OWNER) {
        if (o.hidden) throw new Error("not yours");
        return { agent: { name: "Nova" } };
      }
      if (cap === "access.groups.get")
        return {
          group: {
            members: [
              { kind: "agent", id: DOER },
              { kind: "agent", id: "agt_b" },
            ],
          },
        };
      return h.ctx.call(cap, input);
    },
    now: () => h.clock.t,
    log: () => undefined,
  };
  // what the runtime does: every turn that ends is looked at
  const pending: Promise<unknown>[] = [];
  engine.subscribe((ev) => {
    if (ev.type === "turn.completed" || ev.type === "turn.failed" || ev.type === "turn.cancelled")
      pending.push(onTurnEnded(h.ctx, host, engine, ev));
  });
  const settle = async (): Promise<void> => {
    await engine.idle("thr_t1");
    await Promise.all(pending.splice(0));
    await engine.idle("thr_t1");
    await Promise.all(pending.splice(0));
  };
  const wake = () => onTaskEvent(h.ctx, host, engine, { name: "task.created", payload: { taskId: t.id } });
  const sweep = () => sweepBaton(h.ctx, host, engine);
  return { h, provider, engine, host, sent, settle, wake, sweep, task: t };
}
