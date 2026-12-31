import { withStep } from "../../../lib/words/next-step.ts";

// What to tell a person about something that failed: the product's own sentence, else the error's words, else `or`.
// A programming error or the browser's own error is never shown: its words mean nothing to a person.
const NOT_FOR_PEOPLE = new Set(["TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError"]);
const theirs = (e: Error): boolean => NOT_FOR_PEOPLE.has(e.name) || (typeof DOMException === "function" && e instanceof DOMException);

export function why(e: unknown, or = "That did not work."): string {
  const sentence = (e as { sentence?: unknown } | null)?.sentence;
  if (typeof sentence === "string" && sentence) return sentence;
  return withStep(e instanceof Error && e.message && !theirs(e) ? e.message : or, e);
}
