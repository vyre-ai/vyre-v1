// What a person reads before an agent's post goes to others: every word of it, in the order it will stand on the Forum. Who reads it is in the question above.
import { visibleWords } from "./visible-text.ts";

const MARK: Record<string, string> = { idea: "Idea", fun: "Fun" };

export function forumPostRows(input: Record<string, unknown>): { label: string; text: string }[] {
  const row = (label: string, v: unknown): { label: string; text: string }[] => (typeof v === "string" && v !== "" ? [{ label, text: visibleWords(v) }] : []);
  const choices = Array.isArray(input["choices"]) ? input["choices"].map(String).join("\n") : "";
  return [...row("Post", input["body"]), ...row("Longer part", input["more"]), ...row("Choices", choices), ...row("Marked as", MARK[String(input["mark"])])];
}
