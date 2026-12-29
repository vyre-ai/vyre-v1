// What on a chat is owed an answer by a person. An offer ("Want me to ...?") is a card marked offer and never is.
/** Words that open an offer: the agent can go on without an answer. */
export const looksLikeOffer = (prompt: string): boolean => /^\s*(want me to|would you like me to|do you want me to|shall i also|should i also)\b/i.test(prompt);

/** The waiting cards of a chat that somebody owes an answer: offers are not among them. */
export function owedCards<T>(rows: T[]): T[] {
  return rows.filter((r) => {
    try {
      return (JSON.parse(String((r as { data?: unknown }).data ?? "{}")) as { offer?: unknown }).offer !== true;
    } catch {
      return true;
    }
  });
}
