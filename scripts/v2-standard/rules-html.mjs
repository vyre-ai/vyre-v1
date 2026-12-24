// no-html-from-data and labelled-icon-button: the two rules about markup strings in ui/src/v2.
// A value is safe in markup only when it is static text or an esc(...) call. When the checker is unsure it flags.
import { JS_LIKE, isTest, isUiV2, matchClose, skipBraces, skipQuoted, splitTopLevel } from "./common.mjs";
import { GAP, joinedOf } from "./scan.mjs";

const SINK = /(?<![\w$])(?:[\w$]+\s*\.\s*)?(?:innerHTML|outerHTML)\s*(\+?=)(?!=)|\binsertAdjacentHTML\s*\(|\bdocument\s*\.\s*write(?:ln)?\s*\(/g;

/** Replace literals in an expression by one letter each: T template (checked inside), S string, E esc(...) call. unsafe is set when a template holds an unsafe placeholder. */
function abstractExpr(e) {
  let abs = "";
  let unsafe = false;
  for (let i = 0; i < e.length; i++) {
    const c = e[i];
    if (c === "'" || c === '"') {
      const end = skipQuoted(e, i);
      if (end < 0) return { abs: abs + "?", unsafe: true };
      abs += "S";
      i = end - 1;
    } else if (c === "`") {
      const end = skipQuoted(e, i);
      if (end < 0) return { abs: abs + "?", unsafe: true };
      if (!templateSafe(e.slice(i + 1, end - 1))) unsafe = true;
      abs += "T";
      i = end - 1;
    } else if (c === "e" && e.startsWith("esc", i) && !/[\w$.]/.test(e[i - 1] ?? " ") && /^\s*\(/.test(e.slice(i + 3))) {
      const open = e.indexOf("(", i + 3);
      const close = matchClose(e, open);
      if (close < 0) return { abs: abs + "?", unsafe: true };
      abs += "E";
      i = close;
    } else abs += c;
  }
  return { abs: abs.replace(/\s+/g, " ").trim(), unsafe };
}

const PIECE = "[TSE]";
const SAFE_SHAPES = [
  new RegExp(`^${PIECE}(?: \\+ ${PIECE})*$`),
  new RegExp(`^(?:[^?:]|\\?\\.)+\\? ?${PIECE}(?: \\+ ${PIECE})* ?: ?${PIECE}(?: \\+ ${PIECE})*$`),
  new RegExp(`^(?:[^?:&|]|\\?\\.)+ ?&& ?${PIECE}$`),
  new RegExp(`^[\\w$.\\[\\]?]+\\.map\\( ?(?:\\([^()]*\\)|[\\w$]+) ?=> ?\\(? ?${PIECE} ?\\)? ?\\)(?:\\.join\\( ?S? ?\\))?$`),
];

/** True when the expression (the inside of a placeholder, or a right hand side) can carry no data into markup. */
export function exprSafe(expr) {
  const { abs, unsafe } = abstractExpr(expr.trim());
  if (unsafe) return false;
  return SAFE_SHAPES.some((re) => re.test(abs));
}

/** True when every placeholder inside a template literal body is safe. */
export function templateSafe(body) {
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\") {
      i++;
      continue;
    }
    if (body[i] === "$" && body[i + 1] === "{") {
      const end = skipBraces(body, i + 1);
      if (end < 0) return false;
      if (!exprSafe(body.slice(i + 2, end - 1))) return false;
      i = end - 1;
    }
  }
  return true;
}

/** The expression that starts at s[i]: up to a semicolon, a closing bracket, a gap, or a line end that does not continue it. */
function readExpr(s, i) {
  const start = i;
  let depth = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === GAP) return { text: s.slice(start, i), complete: false };
    if (c === "'" || c === '"' || c === "`") {
      const e = skipQuoted(s, i);
      if (e < 0) return { text: s.slice(start), complete: false };
      i = e;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return { text: s.slice(start, i), complete: true };
      depth--;
    } else if (c === ";" && depth === 0) return { text: s.slice(start, i), complete: true };
    else if (c === "\n" && depth === 0) {
      const head = s.slice(start, i).trimEnd();
      const next = s.slice(i + 1).trimStart()[0] ?? "";
      if (head && !/[+?:,(&|=]$/.test(head) && !/^[+.?:&|]/.test(next)) return { text: head, complete: true };
    }
    i++;
  }
  return { text: s.slice(start), complete: true };
}

export function htmlFromData(file) {
  if (!isUiV2(file.path) || !JS_LIKE.test(file.path) || isTest(file.path)) return [];
  const { text, lineAt } = joinedOf(file, "code");
  const out = [];
  for (const m of text.matchAll(SINK)) {
    const line = lineAt(m.index);
    let rhs;
    if (m[1]) rhs = readExpr(text, m.index + m[0].length);
    else {
      const open = m.index + m[0].length - 1;
      const close = matchClose(text, open);
      const inner = text.slice(open + 1, close < 0 ? text.length : close);
      const args = splitTopLevel(inner);
      const arg = m[0].includes("insertAdjacentHTML") ? args[1] : args[0];
      rhs = { text: arg ?? "", complete: close >= 0 };
    }
    if (!rhs.complete || !exprSafe(rhs.text)) {
      out.push({ line, rule: "no-html-from-data", message: "markup built from a value; wrap each value in esc( ) or set textContent" });
    }
  }
  return out;
}

const ICON_BUTTON = /<button\b([^>\u0001]*)>\s*<svg\b(?:(?!<\/?button\b)[^\u0001])*?<\/svg>\s*<\/button>/g;

export function iconButtons(file) {
  if (!isUiV2(file.path) || !JS_LIKE.test(file.path) || isTest(file.path)) return [];
  const { text, lineAt } = joinedOf(file, "code");
  const out = [];
  for (const m of text.matchAll(ICON_BUTTON)) {
    if (/aria-label(?:ledby)?\s*=/.test(m[1])) continue;
    out.push({ line: lineAt(m.index), rule: "labelled-icon-button", message: "an icon only button needs an aria-label (and a title)" });
  }
  return out;
}
