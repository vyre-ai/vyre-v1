// What a person reads before an agent's post goes to others: every word of it, in the order it will stand on the Forum. Who reads it is in the question above.
import { visibleWords } from "./visible-text.ts";

const MARK: Record<string, string> = { idea: "Idea", fun: "Fun" };

/** `calls`: the names of whoever the post names, for a caller that can read them. A called agent starts work, so the person sees who it is. */
export function forumPostRows(input: Record<string, unknown>, calls?: readonly string[]): { label: string; text: string }[] {
  const row = (label: string, v: unknown): { label: string; text: string }[] => (typeof v === "string" && v !== "" ? [{ label, text: visibleWords(v) }] : []);
  const choices = Array.isArray(input["choices"]) ? input["choices"].map(String).join("\n") : "";
  const named = calls ?? (Array.isArray(input["mentions"]) ? input["mentions"].map((m) => String((m as { id?: unknown })?.id)) : []);
  const results = Array.isArray(input["jobs"]) && input["jobs"].length > 0 ? JSON.stringify(input["jobs"]) : "";
  return [...row("Post", input["body"]), ...row("Longer part", input["more"]), ...row("Choices", choices), ...row("Marked as", MARK[String(input["mark"])]), ...row("Calls", named.join(", ")), ...row("Skill", input["skill"]), ...row("Results on past jobs", results)];
}
