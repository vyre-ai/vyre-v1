// What a stopped act is, read strictly (the Allow buttons). An act is readable only when every part that decides whom or what it reaches is understood and fits on the stop line; anything else, a field this file
// does not know included, is not, and then only the very same act can be let go by, once.
import { actWithTarget, actionWords, choiceOf, redact } from "../../lib/hooks.ts";
import type { HookFire } from "../../lib/hooks.ts";
import { definitionHash } from "../../lib/grants.ts";

export interface Act {
  /** The capability, or the tool when there is none */ key: string;
  targets: string[];
  /** What the stop line says was stopped, and for whom */ words: string;
  readable: boolean;
  /** The same print is the same act */ print: string;
}
type Rec = Record<string, unknown>;
/** The stop line and the answered line keep 200 characters: longer words would be cut, and a cut line hides something. */
const MAX_WORDS = 190;
/** Control, invisible and direction-changing characters, and every space but the plain one: a line with one can read as something else. */
const HIDDEN = /[\p{C}\u2028\u2029]|(?! )\p{Z}/u;
const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const NUMBER = /^\+[1-9][0-9]{6,14}$/;

const KNOWN: Readonly<Record<string, readonly string[]>> = {
  email: [
    "to", "cc", "bcc", "subject", "text", "html", "mailboxId", "senderId", "route", "sendAt", "holdFor", "unsubscribe",
  ],
  text: ["to", "body", "numberId", "senderId"],
  link: ["url", "prompt"],
  file: [
    "file_path", "notebook_path", "content", "old_string", "new_string", "replace_all", "edits", "new_source",
    "cell_id", "cell_type", "edit_mode",
  ],
  command: ["command", "description", "timeout", "run_in_background"],
};
const onlyKeys = (o: Rec, known: readonly string[]): boolean => Object.keys(o).every((k) => known.includes(k));
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

/** One recipient: a plain address, or { address, name }. */
function addressOf(v: unknown): string | null {
  const a = isRec(v) && onlyKeys(v, ["address", "name"]) ? v["address"] : v;
  return typeof a === "string" && a.length <= 120 && ADDRESS.test(a) ? a.toLowerCase() : null;
}
function emails(i: Rec): string[] | null {
  const all = [i["to"], i["cc"], i["bcc"]].flatMap((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]));
  const out = all.map(addressOf);
  return out.every((x): x is string => x !== null) ? out : null;
}
function host(v: unknown): string[] | null {
  if (typeof v !== "string" || !URL.canParse(v)) return null;
  const u = new URL(v);
  return /^https?:$/.test(u.protocol) && u.username === "" && u.password === "" && u.host !== "" ? [u.host] : null;
}
function path(i: Rec): string[] | null {
  if (i["file_path"] !== undefined && i["notebook_path"] !== undefined) return null;
  const p = i["file_path"] ?? i["notebook_path"];
  const edits = i["edits"] ?? [];
  if (!Array.isArray(edits)) return null;
  if (!edits.every((e) => isRec(e) && onlyKeys(e, ["old_string", "new_string", "replace_all"]))) return null;
  // absolute and already in its shortest form: no "..", no ".", no empty part
  const plain =
    typeof p === "string" && p.startsWith("/") && p.slice(1).split("/").every((s) => s !== "" && s !== "." && s !== "..");
  return plain ? [p] : null;
}
/** Everyone and everything the act reaches, or null when that can not be said for certain. */
function reach(key: string, input: unknown): string[] | null {
  const kind = choiceOf(key)?.key ?? "";
  const known = KNOWN[kind];
  if (!known || key === "WebSearch" || !isRec(input)) return null;
  const { idempotencyKey: _once, ...i } = input;
  if (!onlyKeys(i, known)) return null;
  const c = i["command"];
  const found =
    kind === "email"
      ? emails(i)
      : kind === "text"
        ? typeof i["to"] === "string" && NUMBER.test(i["to"])
          ? [i["to"]]
          : null
        : kind === "link"
          ? host(i["url"])
          : kind === "file"
            ? path(i)
            : typeof c === "string" && c.trim() !== ""
              ? [c]
              : null;
  if (!found || found.length === 0) return null;
  const targets = [...new Set(found)].sort();
  return !targets.some((t) => HIDDEN.test(t) || redact(t, 1000) !== t) ? targets : null;
}
/** The words for an act and everything it reaches: "sending an email to sara@acme.com and lee@acme.com". */
const wordsOf = (key: string, targets: string[]): string => actWithTarget(key, targets.join(" and "));

export async function actOf(f: HookFire): Promise<Act> {
  const key = f.cap ?? f.tool ?? f.event;
  const targets = reach(key, f.input);
  if (targets) {
    const words = wordsOf(key, targets);
    if (words.length <= MAX_WORDS)
      return { key, targets, words, readable: true, print: await definitionHash({ event: f.event, key, targets }) };
  }
  const { idempotencyKey: _once, ...input } = isRec(f.input) ? f.input : { value: f.input };
  const what =
    f.event === "prompt.submit" ? "a message" : f.event === "helper.start" ? "starting a helper" : actionWords(key);
  return {
    key,
    targets: [],
    words: f.event === "prompt.submit" ? what : `${what}, with more to it than this line can show`,
    readable: false,
    print: await definitionHash({ event: f.event, key, tool: f.tool, input, prompt: f.prompt, title: f.title }),
  };
}
