// What a watching routine or alarm listens to: a chat channel, a mailbox, or the server's own checks. Kept as one string, so a routine has one row for it whatever it is.
export interface Watch {
  on: "message" | "mail" | "health";
  channelId?: string;
  mailboxId?: string;
  /** one health check's key; none means any of them */
  check?: string;
}

const HEALTH = "health:";

/** The string kept for it, or null when it does not name what it listens to. */
export function watchRef(w: Watch | null | undefined): string | null {
  if (w?.on === "message") return w.channelId?.startsWith("chn_") ? w.channelId : null;
  if (w?.on === "mail") return w.mailboxId?.startsWith("mbx_") ? w.mailboxId : null;
  if (w?.on === "health") return HEALTH + (w.check ?? "");
  return null;
}

export function watchOf(ref: string): Watch {
  if (ref.startsWith(HEALTH)) return { on: "health", ...(ref.length > HEALTH.length ? { check: ref.slice(HEALTH.length) } : {}) };
  if (ref.startsWith("mbx_")) return { on: "mail", mailboxId: ref };
  return { on: "message", channelId: ref };
}
