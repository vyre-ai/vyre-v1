// The line Vyre leaves when an agent has not started on a message (DESIGN-AGENTS-2.0 part 4): written under Vyre's own name, never as the person who asked, so it is no message of theirs. It wakes the chat's lead, who
// works with that person's rights and no more. Only the server calls it; the words are fixed here, and the lead comes from the chat, never from the caller.
import { HOST_SERVICE, isHostService } from "../../../lib/trust.ts";
import { agentsOf, ensure, insertMessage, messageBy, raise, threadBy, together } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { lineId, oneLine } from "./connect-line.ts";
import { rootOf } from "./may-read.ts";
import { deliver, readableBy } from "./post.ts";

export interface WaitingLineInput {
  threadId: string;
  /** the agent that has not started */
  agentId: string;
  /** its name, as the person may read it */
  name: string;
  /** who the waiting work is for */
  personId: string;
  minutes: number;
  /** the same for a repeat of the same notice: it leaves one line and wakes the lead once */
  key: string;
  /** it started on a task and stopped without passing it on (engine/handlers/task-baton.ts) */
  stopped?: boolean;
}

/** `told` is false when no other agent leads the chat. */
export async function waitingLine(ctx: ChatCtx, input: WaitingLineInput): Promise<{ told: boolean }> {
  ensure(ctx.db);
  if (!isHostService(ctx.principal) || ctx.actingFor !== undefined)
    raise(ctx, "permission.no_grant", "Only the Space itself says that a message is waiting.");
  const t = threadBy(ctx.db, input.threadId);
  if (!t || !readableBy(ctx, t, input.personId))
    raise(ctx, "validation.not_found", "That chat does not exist or is not theirs to read.");
  const id = lineId(input.threadId, `waiting:${input.key}`);
  if (messageBy(ctx.db, id)) return { told: true };
  if (t.closedAt !== undefined) raise(ctx, "validation.bad_input", "This chat is closed, so no line is added to it.");
  const leadIn = (thread: string): string | undefined => agentsOf(ctx.db, thread).find((a) => a.mode === "lead")?.agentId;
  const lead = leadIn(t.id) ?? leadIn(rootOf(ctx, t).id);
  if (lead === undefined || lead === input.agentId) return { told: false };
  const what = input.stopped
    ? `stopped ${input.minutes} minutes ago without passing this task on`
    : `has not started on a message here for ${input.minutes} minutes`;
  const body = `${oneLine(input.name) || "An agent"} ${what}. Please look at it, or give the work to someone else.`;
  together(ctx, () => {
    const m = insertMessage(ctx, t.id, { id, author: HOST_SERVICE, kind: "quiet", body });
    deliver(
      { ...ctx, actingFor: input.personId },
      t,
      m,
      [{ kind: "agent", id: lead }],
      { kind: "service", id: HOST_SERVICE },
      { notify: false, quiet: true, job: true },
    );
  });
  return { told: true };
}
