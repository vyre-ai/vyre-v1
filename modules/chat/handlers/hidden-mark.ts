// "Vault hid a password from the model": the mark on a person's own message while the Space hides confidential information from AI. The words they see are never touched.
import { hideSaid, hidingSince } from "../../../lib/hide-said.ts";
import type { ChatCtx } from "../projections.ts";
import { chatChoice, readHideSetting } from "./hiding.ts";

interface Said {
  body?: unknown;
  createdAt?: unknown;
  author?: unknown;
  threadId?: unknown;
}

export async function markHidden<M>(ctx: ChatCtx, messages: readonly M[]): Promise<M[]> {
  const me = ctx.principal?.kind === "person" ? ctx.principal.id : undefined;
  const held = messages.map((m) => {
    const s = m as Said;
    const author = s.author as { kind?: unknown; id?: unknown } | undefined;
    return me !== undefined && author?.kind === "person" && author.id === me && typeof s.body === "string" && hideSaid(s.body) !== s.body;
  });
  if (!held.includes(true)) return [...messages];
  const since = await hidingSince(async () => readHideSetting(ctx));
  if (since === null) return [...messages];
  // a message sent before the switch was turned on may already have reached a model: nothing is claimed for it
  // a chat turned off claims nothing; one turned back on claims only what was said since
  const from = (m: Said): number => {
    const c = typeof m.threadId === "string" ? chatChoice(ctx, m.threadId) : undefined;
    return !c ? since : c.off ? Number.POSITIVE_INFINITY : Math.max(since, c.at);
  };
  return messages.map((m, i) => (held[i] && Number((m as Said).createdAt) >= from(m as Said) ? { ...m, passwordHidden: true, modelSaw: hideSaid(String((m as Said).body)) } : m));
}
