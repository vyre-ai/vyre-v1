// The small ticks beside the last message a person sent: one while it is on its way, two once the server has it, two in blue once it was read, each with its word.
import type { Message } from "./queries.ts";
import { atWork, readers } from "./queued.ts";
import { firstName, icon, type RoomState } from "./view.ts";
import { h, type VNode } from "./vnode.ts";

type Said = Extract<Message, { k: "m" }>;
export type Tick = "sending" | "received" | "read";

const WORD: Record<Tick, string> = { sending: "Sending", received: "Received", read: "Read" };

/** Who has read it, as far as this chat shows: whoever answered below it, and the agent it is meant for once that one is at work and no longer has it waiting. */
export function readBy(s: RoomState, m: Said): string[] {
  const all = s.view?.messages ?? [];
  const below = all.slice(all.findIndex((x) => x.id === m.id) + 1);
  const answered = below.flatMap((x) => (x.k === "m" && x.by !== s.me ? [x.by] : []));
  const meant = m.calls?.length ? m.calls : s.composer?.lead ? [s.composer.lead] : [];
  const waits = readers(s, m);
  const busy = atWork(s).filter((id) => meant.includes(id) && !waits.includes(id));
  return [...new Set([...(m.seenBy ?? []), ...answered, ...(m.replies?.by ?? []).filter((id) => id !== s.me), ...busy])];
}

export function ticks(at: Tick, who: readonly string[] = []): VNode {
  const words = WORD[at] + (who.length ? " by " + who.join(" and ") : "");
  return h("span", { cls: "rm-ticks " + at, attrs: { role: "img", "aria-label": words, title: words } }, icon(at === "sending" ? "check" : "ticks"), WORD[at]);
}

/** The ticks of a message the server has. */
export function ticksOf(s: RoomState, m: Said): VNode {
  const who = readBy(s, m);
  return ticks(who.length ? "read" : "received", who.map((id) => firstName(s, id)));
}
