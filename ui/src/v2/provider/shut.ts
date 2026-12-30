// A chat that is not this person's to read: it was never theirs, they were taken out of it or of its project or suspended, it was deleted, or there is no such chat. One sentence for all of them, so it never tells that a private chat is there. The computer and the phone say the same and stop asking.

export const SHUT = "This chat is not here, or you may not see it.";
export const SHUT_PROJECT = "This project is not here, or you may not see it.";

/** What a watch of a chat hands over once the server refuses to read it. */
export const SHUT_VIEW = { shut: true } as const;
export const isShut = (v: unknown): boolean => !!v && typeof v === "object" && (v as { shut?: unknown }).shut === true;

/** The server's answer means "not for you", not "not just now": a slow or lost read never says this. */
export function refusesMe(e: unknown): boolean {
  const code = String((e as { code?: unknown } | null)?.code ?? "");
  return code.endsWith("not_found") || code === "permission.suspended";
}

/** A side call about the chat was refused. Only the chat itself being refused closes it: a call may be refused for a reason of its own, so the chat is read once to know. */
export function ifShut(e: unknown, readChat: () => Promise<unknown>, shut: () => void): void {
  if (!refusesMe(e)) return;
  void readChat().then(() => undefined, (again: unknown) => {
    if (refusesMe(again)) shut();
  });
}
