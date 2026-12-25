// What the changed text of a file says about it, for way.ts. Words can only make a change slower. Where a rule can not be sure, the answer is Locked.
import path from "node:path";
import * as L from "./way-lists.ts";

/** Lines that came and went at one place in a file. */
export interface Hunk {
  added: string[];
  removed: string[];
}
type Where = (file: string) => string;

/** True only when the line is a remark from its start to its very end, and nothing in it is an order to a checker. A line break the editor does not show ends a remark, so `.` must not pass it. */
export const isRemark = (line: string): boolean =>
  (/^\s*\/\/.*$/.test(line) || /^\s*\/\*(?:(?!\*\/).)*\*\/\s*$/.test(line)) && !/\$\{|standard-ok|@ts-|[\r\u2028\u2029]/.test(line);
/** A remark that opens or ends here and not on the same line can switch off lines that did not change. */
const cutsRemark = (line: string): boolean => !isRemark(line) && /\/\*|\*\//.test(line.replace(/\/\*(?:(?!\*\/).)*\*\//g, ""));

const FILE_END = /\.(ts|tsx|js|mjs|css|json|md|png|svg|html|sql|txt|jsonl)$/;
/** Quoted names like "chat.post": a call to another part, or its event. */
function callsIn(line: string): string[] {
  return [...line.matchAll(/["'`]([a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_]*)+)["'`]/g)].map((m) => m[1]!).filter((n) => !FILE_END.test(n));
}
/** Why a call to this name is Locked, or null when it is ordinary work of an ordinary part. */
function callLocked(name: string, screen = false): string | null {
  const [part, ...rest] = name.split(".");
  if (!L.CALL_PARTS.has(part!) && !(screen && L.SCREEN_CALLS.has(part!))) return `calls ${name}, and that part is not ordinary work`;
  return rest.some((r) => L.RISKY_NAME.test(r.replaceAll("_", "-")) || L.RISKY_CALL.test(r)) ? `calls ${name}` : null;
}

/** Where an added import points: a package, or a file by its path from the top. Types bring no code. */
function importsIn(file: string, line: string): { pkg?: string; file?: string }[] {
  if (/^\s*(import|export)\s+type\b/.test(line)) return [];
  return [...line.matchAll(/(?:(?:\b(?:import|export)\b[^"'`]*?|\}\s*|^\s*(?:\*\s*as\s+)?(?:\w+\s+)?)\bfrom|\bimport)\s*["']([^"']+)["']/g)].map(([, to]) => (to!.startsWith(".") ? { file: path.posix.join(path.posix.dirname(file), to!) } : { pkg: to! }));
}
const TESTS_PLACE = /\.test\.|(^|\/)(tests?|fixtures)\//;

/** Brackets and quotes that stay open round lines that did not change: `if (false) {` above a check and `}` below it. */
function leftOpen(lines: string[]): string {
  const n = (c: string): number => lines.reduce((sum, l) => sum + l.split(c).length - 1, 0);
  return [n("{") - n("}"), n("(") - n(")"), n("[") - n("]"), n("`") % 2].join();
}
/** Ways out of a function that stand outside anything newly added. */
function waysOut(lines: string[]): number {
  let deep = 0;
  let out = 0;
  for (const l of lines) {
    if (deep <= 0 && /\b(return|continue|break)\b/.test(l) && !/=>\s*\{?.*\breturn\b|\bfunction\b/.test(l)) out++;
    deep += l.split("{").length - l.split("}").length;
  }
  return out;
}

/** Every style in a file that reaches a card where a person says yes: by its name, or because it names nothing and so reaches every button. In order, for a later one wins. */
export function cardStyles(css: string): string[] {
  const out: string[] = [];
  const open: string[] = [];
  let text = "";
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (ch !== "{" && ch !== "}") {
      text += ch;
      continue;
    }
    const held = ch === "{" ? text.slice(text.lastIndexOf(";") + 1).trim() : text.trim();
    text = "";
    if (ch === "{") {
      open.push(held);
      continue;
    }
    const where = open.filter((o) => !o.startsWith("@")).join(" ");
    const named = where.replace(/\.v2-[\w-]+/g, "");
    const moves = open.some((o) => /^@(-\w+-)?keyframes/i.test(o));
    if (!moves && where !== "" && held !== "" && (L.CARD_STYLE.test(named) || (!/[.#[]|:root/.test(named) && !/^(\s*--[\w-]+\s*:[^;]*;?)+$/.test(held)))) out.push(`${open.join(" ")}{${held}}`);
    open.pop();
  }
  return out;
}

/** Server work: null, or why it is Locked. */
export function serverText(file: string, hunks: Hunk[], isNew: boolean, wayOf: Where): string | null {
  for (const h of hunks) {
    const added = h.added.filter((l) => !isRemark(l));
    const removed = h.removed.filter((l) => !isRemark(l));
    const both = [...added, ...removed];
    if (both.some(cutsRemark)) return "opens or ends a long remark, which can switch off other lines";
    if (file.startsWith("manifests/") && both.some((l) => L.CALL_RIGHTS.test(l))) return "changes what a call may do, or who may use it";
    if (both.some((l) => L.WHO_MAY.test(l))) return "changes a line about who may see or do what";
    if (added.some((l) => L.REACHES_OUT.test(l))) return "reaches out of the computer, runs a program or deletes for good";
    if (added.some((l) => L.HIDDEN_NAME.test(l) || L.OTHER_WAYS.test(l))) return "hides the name of what it calls, or where it goes";
    for (const name of both.flatMap(callsIn)) {
      const why = callLocked(name);
      if (why) return why;
    }
    const does = added.flatMap(callsIn).find((n) => !L.READS.test(n.split(".").at(-1)!));
    if (does && !file.startsWith("manifests/")) return `starts to do ${does}, not only to read`;
    if (added.some((l) => L.BARE_SENTENCE.test(l))) return "a sentence in a longer text, which may be what an agent is told";
    if (added.some((l) => L.ANY_CALL.test(l))) return "calls something whose name is only known later";
    for (const to of added.flatMap((l) => importsIn(file, l))) {
      if (to.pkg !== undefined && !L.PLAIN_PACKAGES.has(to.pkg)) return `brings in ${to.pkg}`;
      if (to.file !== undefined && (TESTS_PLACE.test(to.file) || wayOf(to.file) === "locked")) return `brings in ${to.file}`;
    }
    if (added.some((l) => L.DATABASE.test(l))) return "asks or changes the database";
    // a check looks like any other line, so its name is not asked for
    if (removed.some((l) => l.trim() !== "")) return "a line that was there was changed or taken out";
    if (added.some((l) => L.WIDENS.test(l))) return "a condition may let more through";
    if (added.some((l) => L.CHANGES_VALUE.test(l))) return "changes a value that was there";
    if (added.some((l) => L.CARRIES.test(l))) return "may carry what somebody wrote to the log, to others or out";
    if (isNew) continue; // it goes round nothing that was there
    if (leftOpen(added) !== leftOpen(removed)) return "puts something round lines that did not change";
    if (waysOut(added) > waysOut(removed)) return "can leave before a check that comes later";
  }
  return null;
}

/** Every ${...} in a line, whole, also when it holds more of them. */
function filled(line: string): string[] {
  const out: string[] = [];
  for (let at = line.indexOf("${"); at >= 0; at = line.indexOf("${", at + 2)) {
    let deep = 1;
    let to = at + 2;
    for (; to < line.length && deep > 0; to++) deep += line[to] === "{" ? 1 : line[to] === "}" ? -1 : 0;
    out.push(line.slice(at + 2, deep === 0 ? to - 1 : to).trim());
  }
  return out;
}
/** Text that goes into markup is safe when it is made safe right there, is a count, or only holds more markup that is read by itself. */
const isSafe = (x: string): boolean => L.MADE_SAFE.test(x) || /^[\w.]+\.length$/.test(x) || /\.map\(.*=>\s*`/.test(x) || (/^[^`"']+\?\s*[`"']/.test(x) && /:\s*(["'`])/.test(x));

/** What is filled in on a line that belongs to a longer text begun on another line. A text that begins and ends here is left out. */
function insideTemplate(line: string): string[] {
  let rest = line;
  for (let last = ""; last !== rest; ) {
    last = rest;
    rest = rest.replace(/`(?:[^`$]|\$(?!\{)|\$\{[^`{}]*\})*`/g, "''");
  }
  return filled(rest);
}

/** A screen: the way its text asks for. */
export function screenText(file: string, hunks: Hunk[], wayOf: Where): { way: "logic" | "locked"; why: string } | null {
  let slow: string | null = null;
  for (const h of hunks) {
    const css = file.endsWith(".css");
    const added = h.added.filter((l) => !isRemark(l));
    const removed = h.removed.filter((l) => !isRemark(l));
    const locked = (why: string) => ({ way: "locked" as const, why });
    if (!css && [...added, ...removed].some(cutsRemark)) return locked("opens or ends a long remark, which can switch off other lines");
    if (added.some((l) => L.LETS_IN.test(l))) return locked("can let outside content in, or switches off the check that keeps it out");
    if (!css && added.some((l) => L.LEADS_OUT.test(l))) return locked("can send a person to an outside address, or load something from one");
    if (css && added.some((l) => L.CSS_ESCAPE.test(l.replace(/content:\s*(["']).*?\1/g, "")))) return locked("a style is written so that its words can not be read");
    if (!css && added.some((l) => L.HIDDEN_NAME.test(l) || L.WHOLE_WINDOW.test(l) || L.OTHER_WAYS.test(l))) return locked("hides the name of what it calls, or where it goes");
    if (!css && added.some((l) => L.FAKES_GUARD.test(l))) return locked("gives something else the name of what makes text safe");
    if (!css && added.some((l) => L.JOINED.test(l))) return locked("joins text into the page piece by piece");
    if (!css && added.some((l) => insideTemplate(l).some((x) => !isSafe(x)))) return locked("puts text on the page that is not made safe on the same line");
    if (!css && added.some((l) => L.PRESSES_ITSELF.test(l))) return locked("presses something for the person");
    if (css && [...added, ...removed].some((l) => L.STYLE_OF_RECIPIENT.test(l) && L.HIDES.test(l))) return locked("can hide who gets something");
    const both = [...added, ...removed];
    if (css && (L.CARD_PIECE.test(file) || cardStyles(added.join("\n")).length + cardStyles(removed.join("\n")).length > 0)) return locked("a style of the card where a person says yes");
    if (!css && both.some((l) => L.FROM_OUTSIDE.test(l))) return locked("changes the mark that something came from outside");
    if (!css && both.some((l) => L.YES_OR_NO.test(l))) return locked("changes which button is the yes or the no");
    if (css && both.some((l) => L.NAMED_STYLE.test(l))) slow ??= "a named colour or size, which every screen uses";
    const pressed = both.some((l) => L.PRESSED.test(l)) || (!css && removed.some((l) => L.CONDITION.test(l)));
    const hides = css && both.some((l) => L.HIDES.test(l));
    const shown = !css && removed.some((l) => L.RECIPIENT.test(l)) && removed.length > 0;
    if (shown) return locked("changes a line that shows who gets something");
    if ((pressed || hides) && (L.ASKS_FILE.test(file) || both.some((l) => L.ASKS_FIRST.test(l)))) return locked("changes how a person says yes, or deletes something");
    if (pressed) slow ??= "changes a condition, or when something can be pressed";
    if (hides) slow ??= "can hide something or lie over it";
    const n = (lines: string[]): number => lines.reduce((sum, l) => sum + (l.match(L.TEXT_GUARDS)?.length ?? 0), 0);
    const fills = (lines: string[]): string[] => lines.flatMap(filled);
    if (n(removed) > n(added) && fills(added).length > 0) return locked("text was made safe before it was shown, and now less of it is");
    if (added.some((l) => /<\/?[a-z]/i.test(l) && filled(l).some((x) => !isSafe(x)))) return locked("puts text on the page that is not made safe on the same line");
    for (const name of added.flatMap(callsIn)) {
      const why = callLocked(name, true);
      if (why) return locked(why);
    }
    for (const to of added.flatMap((l) => importsIn(file, l))) {
      if (to.pkg !== undefined && !L.PLAIN_PACKAGES.has(to.pkg)) return locked(`brings in ${to.pkg}`);
      // a piece at the top of v2 is shared by all screens and is itself Locked or not when it changes; a whole part that is Locked is not brought in quickly
      if (to.file !== undefined && (TESTS_PLACE.test(to.file) || (!/^ui\/src\/v2\/[^/]+$/.test(to.file) && wayOf(to.file) === "locked"))) return locked(`brings in ${to.file}`);
    }
    if (added.some((l) => L.CALLS.test(l))) slow = "starts to call the server or keep data";
  }
  return slow === null ? null : { way: "logic", why: slow };
}
