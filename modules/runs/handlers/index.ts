// One handler per runs capability. Lifecycle, step log, waits and reads live in engine.ts; undo and its preview in undo.ts.
import {
  count,
  peopleCounts,
  finish,
  get,
  states,
  list,
  markWaitingCap,
  pinVersion,
  recordKey,
  recordStep,
  replay,
  resume,
  retry,
  start,
  status,
  steps,
  stop,
  waitFor,
} from "./engine.ts";
import { stepIo } from "./step-io.ts";
import {
  askAboutNode,
  nodeFind,
  budgetSet,
  nodeLabel,
  treeFind,
  boardAnswerCap,
  boardListCap,
  boardPutCap,
  messageListCap,
  messageSeenCap,
  messageSendCap,
  messageTakeCap,
  activityList,
  eventsList,
  nodeBeat,
  nodeClaim,
  nodeControl,
  nodeEvent,
  nodeGet,
  nodeMove,
  nodeReclaim,
  nodeStart,
  treeGet,
} from "./node.ts";
import { previewUndo, undo } from "./undo.ts";
import { erase, purge } from "./purge.ts";
import { compare, rerun, saveAsAgent } from "./rerun.ts";
import { toolHandlers as opsTool } from "./ops-tool.ts";
import { asksChats } from "../chat-door.ts";
import type { RunsCtx } from "../projections.ts";
import { agentsOfRun, withReversals } from "../../../lib/reversal.ts";

const own = {
  "runs.activity.list": activityList,
  "runs.board.answer": boardAnswerCap,
  "runs.budget.set": budgetSet,
  "runs.board.list": boardListCap,
  "runs.board.put": boardPutCap,
  "runs.message.list": messageListCap,
  "runs.message.seen": messageSeenCap,
  "runs.message.send": messageSendCap,
  "runs.message.take": messageTakeCap,
  "runs.events.list": eventsList,
  "runs.node.beat": nodeBeat,
  "runs.node.claim": nodeClaim,
  "runs.node.control": nodeControl,
  "runs.node.event": nodeEvent,
  "runs.node.find": nodeFind,
  "runs.node.get": nodeGet,
  "runs.node.label": nodeLabel,
  "runs.node.move": nodeMove,
  "runs.node.reclaim": nodeReclaim,
  ...opsTool,
  "runs.node.rerun": rerun,
  "runs.node.save_as_agent": saveAsAgent,
  "runs.node.compare": compare,
  "runs.node.start": nodeStart,
  "runs.tree.find": treeFind,
  "runs.tree.get": treeGet,
  "runs.erase": erase,
  "runs.purge": purge,
  "runs.count": count,
  "runs.people_counts": peopleCounts,
  "runs.finish": finish,
  "runs.get": get,
  "runs.list": list,
  "runs.mark_waiting": markWaitingCap,
  "runs.pin_version": pinVersion,
  "runs.preview_undo": previewUndo,
  "runs.record_key": recordKey,
  "runs.record_step": recordStep,
  "runs.replay": replay,
  "runs.resume": resume,
  "runs.retry": retry,
  "runs.start": start,
  "runs.status": status,
  "runs.states": states,
  "runs.steps": steps,
  "runs.step_io": stepIo,
  "runs.stop": stop,
  "runs.undo": undo,
  "runs.wait_for": waitFor,
};

type Handler = (ctx: RunsCtx, input: never) => Promise<unknown>;
/** Every call that names a run asks the chat of that run first, so the handler can judge it (chat-door.ts). */
function withChats<T extends Record<string, Handler>>(all: T): T {
  const asks =
    (h: Handler): Handler =>
    async (ctx, input) => {
      if (!asksChats(ctx)) return h(ctx, input);
      for (const v of Object.values((input ?? {}) as Record<string, unknown>).flat())
        if (typeof v === "string" && v.startsWith("run_")) await askAboutNode(ctx, v);
      return h(ctx, input);
    };
  return Object.fromEntries(Object.entries(all).map(([name, h]) => [name, asks(h)])) as T;
}
const base = withChats(own);

/** A person undoing what an agent's Run changed teaches that agent (lib/reversal.ts, memory.corrections.record): the agents that made the Run's writes, and the chat the Run came from. */
export const handlers = withReversals(base, {
  "runs.undo": {
    actOf: async (ctx: { call?(cap: string, input: unknown): Promise<unknown> }, i: { runId: string }) =>
      agentsOfRun(ctx, i.runId),
    was: (_i: unknown, o: { undone?: { summary: string }[] }) => {
      const said = (o?.undone ?? [])
        .map((u) => u.summary)
        .filter((x) => x !== "")
        .slice(0, 2)
        .join("; ");
      return said === "" ? null : said.slice(0, 110);
    },
  },
});
