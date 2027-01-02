// What of a call's input is kept for "keep this" (jobs.ts): only what is needed to do the step again. Everything is left out unless a rule here keeps it, so a field nobody thought of is not kept.
// Never kept: what was typed into a field or written (a password, a form fill, a mail, a record's values), a command's arguments, and long or unknown text. A field name says nothing about what is in it.
import { looksSecretContent } from "../../../lib/secret-files.ts";
import { hideSaid } from "../../../lib/hide-said.ts";
import { commandsOf } from "../../../lib/shell-words.ts";
import { redact } from "../drivers/cli/redact.ts";

export const LEFT = "<left out>";
const SECRETISH = /(pass(word|wd|code|phrase)?s?\b|\bpin\b|secret|token|\botp\b|\bcvv\b|api[ _-]?key|credential|bearer|log[ -]?in\b)/i;

/** A short piece of one line that reads like no secret. */
export const plain = (v: string, max: number): boolean =>
  v.length <= max && !v.includes("\n") && !SECRETISH.test(v) && !looksSecretContent(v) && redact(v) === v && hideSaid(v) === v && !/(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+/=-]{24,}/.test(v);

/** Programs whose next words name what they do ("git push"). For any other program a word may be anything, also a password. */
const HAS_SUBCOMMANDS = /^(git|npm|pnpm|yarn|bun|gh|docker|kubectl|make|cargo|go|railway|systemctl|pip|pip3|brew|apt|apt-get|terraform)$/;
const FILE = /^[\w.~/-]{1,120}\.(py|js|ts|mjs|sh|rb|csv|tsv|json|jsonl|txt|md|pdf|xlsx|docx|yml|yaml|toml|html|sql|log)$/i;

/** A command line as its programs, subcommands, flag names and file names; every other word is "<value>". */
export function commandShape(line: string, depth = 0): string {
  const commands = commandsOf(line);
  if (commands === null) return LEFT;
  return commands
    .map(({ words }) => {
      const out: string[] = [];
      let prog = "";
      for (let i = 0; i < words.length; i++) {
        const w = words[i]!;
        if (prog === "") {
          const set = /^([A-Za-z_]\w*)=/.exec(w);
          if (set) out.push(`${set[1]}=<value>`);
          else {
            prog = w.split("/").pop() ?? "";
            out.push(/^[\w.-]{1,40}$/.test(prog) ? prog : "<value>");
          }
          continue;
        }
        const long = /^(--[A-Za-z][A-Za-z0-9-]{0,40})(=.*)?$/s.exec(w);
        if (/^(ba|z|da)?sh$/.test(prog) && /^-[a-z]*c$/.test(w) && words[i + 1] !== undefined && depth < 3) out.push(w, `"${commandShape(words[++i]!, depth + 1)}"`);
        else if (long) out.push(long[2] === undefined ? long[1]! : `${long[1]}=<value>`);
        // a short flag can carry its value with it (mysql -pSECRET)
        else if (/^-[A-Za-z]/.test(w)) out.push(w.length === 2 ? w : `${w.slice(0, 2)}<value>`);
        else if (FILE.test(w) && plain(w, 120)) out.push(w);
        else if (HAS_SUBCOMMANDS.test(prog) && out.length <= 2 && /^[a-z][a-z:-]{0,20}$/.test(w) && !SECRETISH.test(w)) out.push(w);
        else out.push("<value>");
      }
      return out.join(" ");
    })
    .join("; ");
}

/** A web address without who signs in, its query, or any part of the path that is not a plain word. */
const addressShape = (v: string): string => {
  try {
    const u = new URL(v);
    return `${u.protocol}//${u.host}${u.pathname.split("/").map((p) => (p === "" || /^[A-Za-z][A-Za-z_-]{0,30}$/.test(p) ? p : "...")).join("/")}`;
  } catch {
    return LEFT;
  }
};

/** Fields that say which thing or which way. */
const WHICH = /^(type|typeId|recordType|list|listId|table|collection|kind|template|templateKey|templateId|server|tool|connection|provider|repo|status|state|stage|action|op|method|view|mode|sort|host|computer|folder)$/;
/** Short names a person gave a thing, and what was searched for. */
const NAMED = /^(title|subject|name|label|summary|query)$/;
const WHO = /^(to|cc|bcc|from|recipients?|assignees?|address|email)$/;
const WHERE = /^(path|file_path|notebook_path|cwd|dir)$/;
const COUNTS = /^(limit|count|page|month|year|day|days|hours?|minutes?|quantity|top|max|min)$/;
/** Everything under these was typed or written: only the field names stay. */
const TYPED = /^(fields|values|patch|data|value|body|text|html|content|note|notes|message|pin|password|keys)$/i;

const keptText = (v: string, key: string): string => {
  if (/(^id|Ids?)$/.test(key) && /^[a-z]{2,5}_[A-Za-z0-9]{3,40}$/.test(v)) return v;
  if (key === "command") return commandShape(v).slice(0, 600);
  if (key === "url") return addressShape(v);
  if (WHO.test(key)) return /^([^\s@:]+@[^\s@:]+\.[A-Za-z]{2,}|[a-z]{2,5}_[A-Za-z0-9]{3,40})$/.test(v) ? v : LEFT;
  if (WHICH.test(key)) return /^[\w.:/ -]{1,80}$/.test(v) && plain(v, 80) ? v : LEFT;
  if (NAMED.test(key)) return plain(v, 80) ? v : LEFT;
  if (WHERE.test(key)) return /^[\w .~/-]{1,200}$/.test(v) && plain(v, 200) ? v : LEFT;
  return LEFT;
};

export function repeatInput(v: unknown, key = "", typed = false, depth = 0): unknown {
  const written = typed || TYPED.test(key);
  if (v === null || v === undefined || typeof v === "boolean") return v;
  if (key === "command" && Array.isArray(v)) return keptText(v.map(String).join(" "), key);
  if (typeof v === "string") return v === "" ? v : written ? LEFT : keptText(v, key);
  if (typeof v !== "object") return !written && COUNTS.test(key) ? v : LEFT;
  if (depth > 5) return LEFT;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => repeatInput(x, key, written, depth + 1));
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>)
      // a key is a field's name; one that does not look like a name may itself be what somebody typed
      .filter(([k]) => /^[A-Za-z_][\w.-]{0,40}$/.test(k))
      .map(([k, x]) => [k, repeatInput(x, k, written, depth + 1)]),
  );
}
