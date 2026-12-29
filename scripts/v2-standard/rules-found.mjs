// Rules for faults that were found by hand again and again (29 Dec 2026): no-cut-before-hide, no-folder-left, no-fixed-wait, all-line-breaks, no-bare-number.
import { JS_LIKE, isGenerated, isTest, matchClose } from "./common.mjs";
import { GAP, joinedOf, rowsOf } from "./scan.mjs";

const TEST_FILE = /\.test\.[mc]?[jt]sx?$/;

/** Calls that take passwords and keys out of a text. They know a key by its whole shape, so half a key gets through. */
const HIDE = /(?<![\w$])(?:redact|scrub|mask)[\w$]*\s*\(/g;
const CUT = /\.(?:slice|substring|substr)\s*\(\s*0\s*,/;
const CUT_INTO = /\b(?:const|let)\s+([\w$]+)(?:\s*:\s*string)?\s*=\s*([^;\n]*)/g;

export function cutBeforeHide(file) {
  if (!JS_LIKE.test(file.path) || isTest(file.path) || isGenerated(file)) return [];
  const { text, lineAt } = joinedOf(file, "bare");
  const out = [];
  const add = (at) => out.push({ line: lineAt(at), rule: "no-cut-before-hide", message: "shortens the text before keys are taken out, so half a key stays readable; take them out first, then shorten" });
  const cuts = [...text.matchAll(CUT_INTO)].filter((m) => CUT.test(m[2]) && !new RegExp(HIDE.source).test(m[2]));
  for (const m of text.matchAll(HIDE)) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(text, open);
    const args = text.slice(open + 1, close < 0 ? text.length : close).split(GAP)[0];
    const name = /^\s*([\w$]+)\s*(?:$|,)/.exec(args)?.[1];
    const before = name && cuts.filter((c) => c[1] === name && c.index < m.index).at(-1);
    if (CUT.test(args) || (before && !text.slice(before.index, m.index).includes(GAP))) add(m.index);
  }
  return out;
}

const MAKES = /\bmkdtemp(?:Sync)?\s*\(/;
const REMOVES = /\brm(?:Sync|dir|dirSync)?\s*\(|\bdisposable\b|\bmkdtempDisposable/;

export function folderLeft(file, ctx) {
  if (!TEST_FILE.test(file.path)) return [];
  const row = rowsOf(file).find((r) => MAKES.test(r.bare));
  if (!row || REMOVES.test(ctx.readHead(file.path) ?? "")) return [];
  return [{ line: row.n, rule: "no-folder-left", message: "makes a temporary folder and never removes it; remove it in t.after or after()" }];
}

const WAITS = [/\bawait\s+new\s+Promise\b.*\bsetTimeout\s*\(\s*[\w$]+\s*,\s*([\d_]+)\s*\)/, /\bawait\s+(?:sleep|wait|delay|pause)\s*\(\s*([\d_]+)\s*\)/];
const LOOPS = /\b(?:for|while)\s*\(|\bdo\s*\{/;
/** How far above a wait its loop may start. */
const NEAR = 8;

/** True when the line stands in a loop that looks again: the loop starts on it, or shortly above it and is not closed yet. */
function inLoop(lines, n) {
  const own = lines[n - 1] ?? "";
  if (LOOPS.test(own)) return true;
  const indent = (s) => /^\s*/.exec(s)[0].length;
  let level = indent(own);
  for (let i = n - 2; i >= 0 && i >= n - 1 - NEAR; i--) {
    if (!lines[i].trim() || indent(lines[i]) >= level) continue;
    level = indent(lines[i]);
    if (LOOPS.test(lines[i])) return true;
  }
  return false;
}

export function fixedWait(file, ctx) {
  if (!TEST_FILE.test(file.path)) return [];
  const lines = (ctx.readHead(file.path) ?? "").split("\n");
  const out = [];
  for (const row of rowsOf(file)) {
    const ms = WAITS.map((re) => re.exec(row.bare)?.[1]).find(Boolean);
    if (!ms || Number(ms.replaceAll("_", "")) === 0 || inLoop(lines, row.n)) continue;
    out.push({ line: row.n, rule: "no-fixed-wait", message: `waits ${ms} ms and hopes it was enough, which fails on a busy machine; ask again until it is true, or move the test clock` });
  }
  return out;
}

/** Where words are put into one line for an agent. A line break that is left lets them look like a new line of somebody else. */
const FOR_AGENT = /^(?:modules\/engine|modules\/hooks|modules\/memory|agent\/src|lib)\//;
const FEW_BREAKS = /\.replace(?:All)?\(\s*(?:\/(?:\\r\?\\n|\\n|\[(?:\\r|\\n){1,2}\])[+*]?\/g|"\\n")\s*,\s*(["'`]) ?\1\s*\)/;
const ALL_FIRST = /\bcutHidden\s*\(/;

export function lineBreaks(file) {
  if (!JS_LIKE.test(file.path) || !FOR_AGENT.test(file.path) || isTest(file.path) || isGenerated(file)) return [];
  return rowsOf(file)
    .filter((r) => r.code && FEW_BREAKS.test(r.raw) && !ALL_FIRST.test(r.raw))
    .map((r) => ({ line: r.n, rule: "all-line-breaks", message: "takes out only \\n; other line breaks (\\r, \\u2028, \\u2029, \\u0085) still start a new line. Use cutHidden() from lib/visible-text.ts first, or name them all" }));
}

/** A test that says a number is NOT there, by looking for its bare digits. */
const BARE = [
  /!\s*[\w$.!()[\]]+\.includes\(\s*["'`]\d{3,6}["'`]\s*\)/,
  /\.includes\(\s*["'`]\d{3,6}["'`]\s*\)[^;]*,\s*false\b/,
  /\bdoesNotMatch\([^;]*,\s*\/\d{3,6}\/[a-z]*\s*[,)]/,
];

export function bareNumber(file) {
  if (!TEST_FILE.test(file.path)) return [];
  return rowsOf(file)
    .filter((r) => r.code && BARE.some((re) => re.test(r.raw)))
    .map((r) => ({ line: r.n, rule: "no-bare-number", message: "looks for bare digits, which also stand inside a random id now and then; look for the whole number, like /\\b4100\\b/" }));
}
