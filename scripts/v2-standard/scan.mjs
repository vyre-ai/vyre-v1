// Per line scanning of added code: a copy without comments (code) and a copy where string text is also blanked (bare).
// Template placeholders (the expressions inside ${ }) stay in both copies because they are code.
import { CSS } from "./common.mjs";

export const GAP = "\u0001";

export function scanLine(line) {
  let code = "";
  let bare = "";
  let mode = "code";
  const exprDepth = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const d = line[i + 1];
    if (mode === "code") {
      if (c === "/" && d === "/") break;
      if (c === "/" && d === "*") {
        const e = line.indexOf("*/", i + 2);
        if (e < 0) break;
        code += " ";
        bare += " ";
        i = e + 1;
        continue;
      }
      if (c === "'") mode = "sq";
      else if (c === '"') mode = "dq";
      else if (c === "`") mode = "tpl";
      else if (exprDepth.length > 0) {
        if (c === "{") exprDepth[exprDepth.length - 1]++;
        else if (c === "}") {
          if (exprDepth[exprDepth.length - 1] === 0) {
            exprDepth.pop();
            mode = "tpl";
          } else exprDepth[exprDepth.length - 1]--;
        }
      }
      code += c;
      bare += c;
      continue;
    }
    if (c === "\\") {
      code += c + (d ?? "");
      bare += "  ";
      i++;
      continue;
    }
    if (mode === "tpl" && c === "$" && d === "{") {
      exprDepth.push(0);
      mode = "code";
      code += "${";
      bare += "${";
      i++;
      continue;
    }
    const close = (mode === "sq" && c === "'") || (mode === "dq" && c === '"') || (mode === "tpl" && c === "`");
    code += c;
    bare += close ? c : " ";
    if (close) mode = "code";
  }
  return { code, bare };
}

/** A line that is only the inside of a block comment. */
const COMMENT_BODY = /^\s*\*(?!\/\s*\S)/;

/** Rows for every added line of a file: raw text, code and bare copies. Cached on the file. */
export function rowsOf(file) {
  if (file.rows) return file.rows;
  const css = CSS.test(file.path);
  file.rows = file.added.map((l) => {
    if (css) {
      const code = stripCssComment(l.text);
      return { n: l.n, raw: l.text, code, bare: code };
    }
    if (COMMENT_BODY.test(l.text)) return { n: l.n, raw: l.text, code: "", bare: "" };
    const s = scanLine(l.text);
    return { n: l.n, raw: l.text, code: s.code, bare: s.bare };
  });
  return file.rows;
}

function stripCssComment(line) {
  const noBlock = line.replace(/\/\*.*?\*\//g, " ");
  const open = noBlock.indexOf("/*");
  const text = open >= 0 ? noBlock.slice(0, open) : noBlock;
  return COMMENT_BODY.test(text) ? "" : text;
}

/** The added lines joined into one text per copy, with a gap marker where lines are not next to each other. */
export function joinedOf(file, which) {
  file.joined ??= {};
  if (file.joined[which]) return file.joined[which];
  const starts = [];
  const lines = [];
  let text = "";
  let prev = -2;
  for (const row of rowsOf(file)) {
    if (row.n !== prev + 1) text += (text ? "\n" : "") + GAP + "\n";
    else text += "\n";
    starts.push(text.length);
    lines.push(row.n);
    text += row[which];
    prev = row.n;
  }
  const lineAt = (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lines[lo] ?? 1;
  };
  return (file.joined[which] = { text, lineAt });
}
