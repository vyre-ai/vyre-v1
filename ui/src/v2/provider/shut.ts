// A chat that was open and is not this person's to read any more: they were taken out of it or of its project, suspended, or it was deleted. The computer and the phone say the same and stop asking.

export const SHUT = "You can no longer open this chat.";
export const SHUT_PROJECT = "You can no longer open this project.";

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
