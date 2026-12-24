// CSS rules for ui/src/v2: tokens-only (no raw colour, no !important) reads added lines; scoped-css parses the whole file and
// reports a top level selector that is added and is not under .v2-<mod> (or .v2 in a shared file).
import { CSS, isUiV2, lineOfOffset } from "./common.mjs";
import { rowsOf } from "./scan.mjs";

const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const FUNC_COLOUR = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\s*\(\s*(?!var\()/i;
const IMPORTANT = /!\s*important\b/i;
const GROUP_AT = new Set(["media", "container", "supports", "layer", "scope", "document", "starting-style"]);

const isTokensFile = (path) => /(?:^|\/)tokens\.css$/.test(path);

function hexColour(line) {
  const t = line.replace(/url\([^)]*\)/g, "url()").replace(/"[^"]*"|'[^']*'/g, '""');
  const trimmed = t.trim();
  for (const m of t.matchAll(HEX)) {
    if (![4, 5, 7, 9].includes(m[0].length)) continue;
    const before = t.slice(0, m.index);
    const declaration = before.includes(":") ? !trimmed.endsWith("{") : /;\s*$/.test(t);
    if (declaration) return m[0];
  }
  return null;
}

export function cssTokens(file) {
  if (!CSS.test(file.path) || !isUiV2(file.path) || isTokensFile(file.path)) return [];
  const out = [];
  for (const row of rowsOf(file)) {
    const hex = hexColour(row.code);
    if (hex) out.push({ line: row.n, rule: "tokens-only", message: `colour ${hex} outside tokens.css; use a token with var(--...)` });
    else if (FUNC_COLOUR.test(row.code)) out.push({ line: row.n, rule: "tokens-only", message: "colour function outside tokens.css; use a token with var(--...)" });
    if (IMPORTANT.test(row.code)) out.push({ line: row.n, rule: "tokens-only", message: "!important is not allowed; fix the order or the selector" });
  }
  return out;
}

/** Top level style rules of a stylesheet: their selector text and where it starts and ends. Nested rules and keyframes are not listed. */
export function topLevelRules(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const rules = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "{") {
      const prelude = src.slice(start, i);
      const trimmed = prelude.trim();
      let kind = "style";
      if (trimmed.startsWith("@")) kind = GROUP_AT.has(/^@([\w-]+)/.exec(trimmed)?.[1] ?? "") ? "group" : "skip";
      if (kind === "style" && !stack.some((f) => f === "style" || f === "skip")) {
        const lead = prelude.length - prelude.trimStart().length;
        rules.push({ selector: trimmed, from: start + lead, to: i });
      }
      stack.push(kind);
      start = i + 1;
    } else if (c === "}") {
      stack.pop();
      start = i + 1;
    } else if (c === ";") start = i + 1;
  }
  return rules;
}

function splitSelectors(s) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(" || s[i] === "[") depth++;
    else if (s[i] === ")" || s[i] === "]") depth--;
    else if (s[i] === "," && depth === 0) {
      parts.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(s.slice(start).trim());
  return parts.filter(Boolean);
}

export function scopedCss(file, ctx) {
  const p = file.path;
  if (!CSS.test(p) || !isUiV2(p) || isTokensFile(p)) return [];
  // the module is the folder under ui/src/v2; a nested folder (harness/demo) may also scope by its own name
  const folders = p.split("/").slice(3, -1).filter((f) => f !== "shared");
  const mod = folders[0] ?? null;
  const names = folders.map((f) => f.replace(/[^\w-]/g, "\\$&")).join("|");
  // under the scope class, guarded by it (`.a:where(.v2-mod, .v2-mod *)` keeps the specificity of `.a`), or a state on the page root above it
  const state = "(?:html|:root|body)(?:\\[[^\\]]*\\]|\\.[\\w-]+|:[\\w-]+)*\\s+";
  const scoped = mod
    ? new RegExp(`^(?:${state})?(?::where\\(|:is\\()?\\.v2-(?:${names})(?![\\w-])|:(?:where|is)\\(\\s*\\.v2-(?:${names})(?![\\w-])`)
    : new RegExp(`^(?:${state})?(?::where\\(|:is\\()?\\.v2(?:-[\\w-]+)?(?![\\w-])|:(?:where|is)\\(\\s*\\.v2(?![\\w-])`);
  const whole = ctx.readHead(p) ?? file.added.map((l) => l.text).join("\n");
  const added = new Set(file.added.map((l) => l.n));
  const out = [];
  for (const rule of topLevelRules(whole)) {
    const bad = splitSelectors(rule.selector).find((s) => !scoped.test(s));
    if (!bad) continue;
    const first = lineOfOffset(whole, rule.from);
    const last = lineOfOffset(whole, rule.to);
    let line = 0;
    for (let n = first; n <= last; n++) if (added.has(n)) {
      line = n;
      break;
    }
    if (!line) continue;
    const want = mod ? `.v2-${mod}` : ".v2";
    out.push({ line, rule: "scoped-css", message: `selector "${bad.slice(0, 60)}" is not under ${want}` });
  }
  return out;
}
