import { withStep } from "../../../lib/words/next-step.ts";

// What to tell a person about something that failed: the product's own sentence, else the error's words, else `or`.
export function why(e: unknown, or = "That did not work."): string {
  const sentence = (e as { sentence?: unknown } | null)?.sentence;
  if (typeof sentence === "string" && sentence) return sentence;
  return withStep(e instanceof Error && e.message ? e.message : or, e);
}
