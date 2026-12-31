// The task behind an ask that goes by a number of its own (a key, a service, access). Setting the ask aside is done on that task.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall } from "../provider/types.ts";
import { sharedAsk } from "../shared-ask.ts";

export interface AskTask {
  /** the task of this person, when there is one: only then can they set the ask aside */
  task?: string;
  /** it was set aside, and nobody brought it back */
  aside?: boolean;
}

/** Looks among this person's own tasks. A failed read leaves the card without a cross, and never hides it. */
export async function askTask(call: LiveCall, requestId: string): Promise<AskTask> {
  try {
    const { tasks } = (await call("tasks.list", { scope: "mine", sourceId: requestId, includeSnoozed: true })) as CapMap["tasks.list"]["out"];
    const t = tasks.find((x) => x.state !== "done" && x.state !== "canceled" && !sharedAsk(x));
    return t ? { task: t.id, ...(t.setAside ? { aside: true } : {}) } : {};
  } catch {
    return {};
  }
}
