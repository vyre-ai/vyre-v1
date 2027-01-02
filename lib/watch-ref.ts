// What a watching routine or alarm listens to: a chat channel, a mailbox, the server's own checks, or something happening (lib/routine-news.ts). Kept as one string, so a routine has one row for it whatever it is.
import { newsProblem } from "./routine-news.ts";

export interface Watch {
  on: "message" | "mail" | "health" | "happening";
  channelId?: string;
  mailboxId?: string;
  /** one health check's key; none means any of them */
  check?: string;
  /** something happening: which news, and the parts of it that must have these values */
  event?: string;
  where?: Record<string, unknown>;
}

const HEALTH = "health:";
/** "on:<event> <where>": the where sorted by key, so the same watch is the same string. */
const HAPPENING = "on:";
export const happeningRef = (event: string): string => `${HAPPENING}${event} `;

/** The string kept for it, or null when it does not name what it listens to. */
export function watchRef(w: Watch | null | undefined): string | null {
  if (w?.on === "message") return w.channelId?.startsWith("chn_") ? w.channelId : null;
  if (w?.on === "mail") return w.mailboxId?.startsWith("mbx_") ? w.mailboxId : null;
  if (w?.on === "health") return HEALTH + (w.check ?? "");
  if (w?.on === "happening" && newsProblem(w.event, w.where) === undefined)
    return happeningRef(w.event!) + JSON.stringify(Object.fromEntries(Object.entries(w.where ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))));
  return null;
}

export function watchOf(ref: string): Watch {
  if (ref.startsWith(HEALTH)) return { on: "health", ...(ref.length > HEALTH.length ? { check: ref.slice(HEALTH.length) } : {}) };
  if (ref.startsWith(HAPPENING)) {
    const at = ref.indexOf(" ");
    const where = JSON.parse(ref.slice(at + 1)) as Record<string, unknown>;
    return { on: "happening", event: ref.slice(HAPPENING.length, at), ...(Object.keys(where).length ? { where } : {}) };
  }
  if (ref.startsWith("mbx_")) return { on: "mail", mailboxId: ref };
  return { on: "message", channelId: ref };
}
