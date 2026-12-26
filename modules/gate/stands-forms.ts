// What the card for publishing a form says. Every word it can show stands there whole; what it can not show, it says so.
import { visibleText } from "../../lib/visible-text.ts";

const WHOLE = Number.MAX_SAFE_INTEGER;
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const words = (v: unknown): string => text(v).replaceAll("_", " ");

/** The lines for forms.publish, from what forms.get answers. */
export function formLines(out: Obj): string[] {
  const settings = obj(out["settings"]);
  const fields = (Array.isArray(out["fields"]) ? out["fields"] : []).map(obj);
  const named = (mode: string): string => fields.filter((f) => f["mode"] === mode).map((f) => words(f["field"])).join(", ");
  const lines: string[] = [];
  const say = (label: string, value: string, max: number): void => {
    if (value) lines.push(`${label}: ${visibleText(value, max)}`);
  };
  say("Asks for", named("ask"), WHOLE);
  say("Shows", named("show"), WHOLE);
  // whole: a text or an address cut short could hide what people agree to or where they really go
  say("Consent text", text(settings["consentText"]), WHOLE);
  say("Afterwards says", text(obj(settings["thankYou"])["text"]), WHOLE);
  say("Then opens", text(obj(settings["thankYou"])["redirect"]), WHOLE);
  if (text(out["html"]) || text(out["css"])) lines.push("Has its own page or styling, which can add words and links that are not shown here. Open the form and read it first");
  if (text(out["js"])) lines.push("Runs its own code on the page");
  return lines;
}
