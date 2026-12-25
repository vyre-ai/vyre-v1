// What a person reads before an agent's post goes to others: every word of it, in the order it will stand on the Forum. Who reads it is in the question above.
import { visibleText } from "./visible-text.ts";

const MARK: Record<string, string> = { idea: "Idea", fun: "Fun" };
/** Line breaks and tabs stay; every other hidden character shows as its code. */
const seen = (s: string): string => s.split(/([\n\t])/).map((p) => (p === "\n" || p === "\t" ? p : visibleText(p, p.length))).join("");

export function forumPostRows(input: Record<string, unknown>): { label: string; text: string }[] {
  const row = (label: string, v: unknown): { label: string; text: string }[] => (typeof v === "string" && v !== "" ? [{ label, text: seen(v) }] : []);
  const choices = Array.isArray(input["choices"]) ? input["choices"].map(String).join("\n") : "";
  return [...row("Post", input["body"]), ...row("Longer part", input["more"]), ...row("Choices", choices), ...row("Marked as", MARK[String(input["mark"])])];
}
