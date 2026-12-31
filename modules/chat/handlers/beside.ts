// Notes from one helper to the helper working beside it (chat.helper.note with `to`).
import { agentsOf, hopLimit, insertMessage, lastMessage, lastMessages, mintId, raise, threadBy, together } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { deliver } from "./post.ts";
import type { NoteKind } from "./g24d.ts";

type Row = Record<string, unknown>;

const BESIDE_LIMIT = 10;

/**
 * A note from one helper to another working beside it: same chat above, started by the same person or agent, still running. Nobody else can be named, and a miss says only the names of those.
 * It is written into the other helper's chat under the sender's own identity, and wakes it.
 */
export async function noteBeside(ctx: ChatCtx, h: ThreadRec, to: string, body: string, kind: NoteKind) {
  if (!agentsOf(ctx.db, h.id).some((a) => a.agentId === ctx.principal.id))
    raise(ctx, "validation.precondition_failed", "Only a helper writes to the helpers beside it.");
  if (kind === "result") raise(ctx, "validation.bad_input", "A result goes to the agent that started you, without `to`.");
  const beside = (ctx.db
    .all("SELECT id FROM chat_thread WHERE parentThreadId = ? AND kind = 'helper' AND closedAt IS NULL AND id != ?", h.parentThreadId!, h.id) as Row[])
    .map((r) => threadBy(ctx.db, String(r["id"]))!)
    .filter((s) => s.starter === h.starter);
  const found = beside.filter((s) => s.id === to || (s.title ?? "").toLowerCase() === to.toLowerCase());
  if (found.length !== 1) {
    const names = beside.map((s) => (s.title === undefined ? s.id : `${s.title} (${s.id})`)).join(", ");
    raise(ctx, "validation.not_found", names === "" ? "No other helper is working beside you now." : `Name one helper working beside you: ${names}.`);
  }
  const other = found[0]!;
  const lead = agentsOf(ctx.db, other.id)[0];
  if (!lead) raise(ctx, "validation.precondition_failed", "That helper has no agent to tell.");
  const by = { kind: "agent" as const, id: ctx.principal.id };
  // counted over every helper beside this one, finished ones too, so a finished one does not give the sender its notes back
  const sent = (ctx.db
    .all("SELECT id FROM chat_thread WHERE parentThreadId = ? AND kind = 'helper' AND id != ?", h.parentThreadId!, h.id) as Row[])
    .reduce(
      (n, r) =>
        n +
        lastMessages(ctx.db, String(r["id"]), 200).filter((m) =>
          m.blocks.some((b) => b.type === "helper_note" && (b.data as Row)["fromHelper"] === h.id),
        ).length,
      0,
    );
  const depth = (lastMessage(ctx.db, h.id)?.depth ?? 0) + 1;
  if (sent >= BESIDE_LIMIT || depth > (await hopLimit(ctx)))
    raise(ctx, "validation.precondition_failed", "The helpers have passed this on too many times. Put what you found in your result.");
  const title = h.title ?? "a helper";
  const m = together(ctx, () => {
    const m = insertMessage(ctx, other.id, {
      author: by.id,
      kind: "agent",
      body: `From ${title}, a helper beside you: ${body}`,
      depth,
      blocks: [
        {
          type: "helper_note",
          v: 1,
          id: mintId("blk", ctx.now()),
          data: { direction: "side", kind, from: by, state: "sent", fromHelper: h.id, title },
          state: "sent",
          traceId: ctx.trace.traceId,
        },
      ],
    });
    ctx.emit("helper.note", other.id, { helperThreadId: other.id, direction: "side", kind, messageId: m.id });
    deliver(ctx, other, m, [{ kind: "agent", id: lead.agentId }], by, { notify: false, job: lead.agentId === by.id });
    return m;
  });
  return { messageId: m.id };
}
