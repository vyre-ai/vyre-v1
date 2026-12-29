// What to tell a person about something that failed: the product's own sentence, else the error's words, else `or`.
export function why(e: unknown, or = "That did not work."): string {
  const sentence = (e as { sentence?: unknown } | null)?.sentence;
  if (typeof sentence === "string" && sentence) return sentence;
  return e instanceof Error && e.message ? e.message : or;
}
