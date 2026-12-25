// The line a connect card leaves after it is answered (b-connect2, 15 Nov 2026; b-connect3, 16 Nov 2026): one quiet line, written as the agent that asked and not as the person who answered, so it is no message of theirs
// (not in their messages, their search or their export) and carries no name. It still starts the agent's turn: the agent is mentioned on it, as the person it works for.
// The caller gives only the answered request's id. The chat, the agent, the asker and the words come from that request (vault.connect_card.line), never from the caller; only the person the card was asked for may call it,
// the agent must be one of the chat's, and the line is never the person's typed words (the review of 77603b1d6, blocker 1).
import { lineId } from "../../../lib/line-id.ts";
import { insertMessage, messageBy, raise, threadBy, together } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { person } from "./people-names.ts";
import { agentsOf } from "../projections.ts";
import { deliver } from "./post.ts";
import { canSpeak, rootOf } from "./may-read.ts";

/** A name someone else chose, made safe to stand in a line of the server's: one line, no control characters, at most 60 characters. */
export const oneLine = (name: string): string =>
  name
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();

export async function connectLine(ctx: ChatCtx, input: { requestId: string }) {
  const refuse = (): never => raise(ctx, "permission.no_grant", "That is not yours to answer.");
  if (ctx.principal.kind !== "person" || ctx.actingFor !== undefined) return refuse();
  if (!ctx.call) return refuse();
  let line: {
    answeredAt?: number;
    state?: string;
    service?: string;
    asker?: string;
    threadId?: string;
    agentId?: string;
  };
  try {
    line = (await ctx.call("vault.connect_card.line", { requestId: input.requestId })) as typeof line;
  } catch {
    return refuse();
  }
  if (line.asker !== ctx.principal.id || !line.threadId || !line.agentId || !line.service) return refuse();
  if (line.state !== "connected" && line.state !== "declined") return refuse();
  const t = threadBy(ctx.db, line.threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  const agentId = line.agentId;
  const root = rootOf(ctx, t);
  if (
    !agentsOf(ctx.db, t.id).some((a) => a.agentId === agentId) &&
    !agentsOf(ctx.db, root.id).some((a) => a.agentId === agentId)
  )
    return refuse();
  // the service's title is text a connector's publisher wrote: it is cleaned before it goes into the words an agent is woken with
  const title = oneLine(line.service);
  if (title === "") return refuse();
  const body =
    line.state === "connected" ? `${title} is connected.` : `Not connecting ${title} now. Carry on without it.`;
  // one line per answer: its message id is made from the request's id, the answer and when it was given, so a replay of the same answer finds the line that exists and posts and wakes nothing, while a later answer
  // (a card folded with Not now, opened again and connected) is a new line
  const id = lineId(input.requestId, `${line.state}:${line.answeredAt ?? 0}`);
  const had = messageBy(ctx.db, id);
  if (had) return { messageId: had.id };
  const { asker } = line;
  const m = together(ctx, () => {
    const m = insertMessage(ctx, t.id, { id, author: agentId, kind: "quiet", body });
    deliver(
      ctx,
      t,
      m,
      [{ kind: "agent", id: agentId }],
      { kind: "person", id: asker },
      { notify: false, quiet: true },
    );
    return m;
  });
  return { messageId: m.id };
}

/**
 * A plain key an agent asked for was added or declined by somebody else than the person it works for (another admin): the agent is told in a quiet line that names who did it, never in words put under the asker's name.
 * The engine tells it in the asker's own words only when the asker answered. Everything here comes from the Vault's own event; the asker must still be able to speak in that chat.
 */
export async function keyAnsweredByOther(
  ctx: ChatCtx,
  event: {
    name: string;
    actor?: string;
    payload: {
      requestId?: string;
      name?: string;
      service?: string;
      handle?: string;
      note?: string;
      threadId?: string;
      agentId?: string;
      asker?: string;
    };
  },
): Promise<string[]> {
  const { requestId, service, handle, note, threadId, agentId, asker } = event.payload;
  const by = event.actor;
  if (service || !requestId || !threadId || !agentId || !asker || !by?.startsWith("usr_") || by === asker) return [];
  const t = threadBy(ctx.db, threadId);
  if (!t || !canSpeak({ ...ctx, principal: { kind: "person", id: asker }, actingFor: undefined } as ChatCtx, t)) return [];
  const root = rootOf(ctx, t);
  if (![t.id, root.id].some((id) => agentsOf(ctx.db, id).some((a) => a.agentId === agentId))) return [];
  const added = event.name === "vault.request_fulfilled";
  const id = lineId(requestId, added ? "added" : "not-added");
  if (messageBy(ctx.db, id)) return [requestId];
  const who = oneLine((await person(ctx, by))?.name ?? "") || "Another admin";
  const key = oneLine((event.payload.name ?? "").replace(/_+/g, " ").replace(/\s+key$/i, ""));
  const body = added
    ? `${who} added the ${key} key${handle ? ` as ${handle}` : ""}. Carry on.`
    : `${who} did not add the ${key} key${note ? `: ${oneLine(note)}` : "."}`;
  together(ctx, () => {
    const m = insertMessage(ctx, t.id, { id, author: agentId, kind: "quiet", body });
    deliver(ctx, t, m, [{ kind: "agent", id: agentId }], { kind: "person", id: asker }, { notify: false, quiet: true });
  });
  return [requestId];
}

export { lineId };
