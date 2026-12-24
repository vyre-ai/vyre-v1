// Rules that need more than one line: no-empty-catch, no-secret-in-log, manifest-complete.
import { JS_LIKE, isGenerated, isTest, lineOfOffset, matchClose, splitTopLevel, stripComments } from "./common.mjs";
import { GAP, joinedOf } from "./scan.mjs";

const EMPTY_CATCH = /\bcatch\b\s*(?:\([^)]*\))?\s*\{\s*\}/g;
const SWALLOW = /\.catch\s*\(\s*(?:\(\s*[\w$]*\s*\)|[\w$]+)\s*=>\s*(?:\{\s*\}|undefined|void 0)\s*\)|\.catch\s*\(\s*(?:noop|\(\)\s*=>\s*\{\s*\})\s*\)/g;

export function emptyCatch(file) {
  if (!JS_LIKE.test(file.path) || isGenerated(file)) return [];
  const { text, lineAt } = joinedOf(file, "bare");
  const out = [];
  for (const re of [EMPTY_CATCH, SWALLOW]) {
    for (const m of text.matchAll(re)) {
      out.push({ line: lineAt(m.index), rule: "no-empty-catch", message: "throw a typed error or return a typed result; never swallow an error" });
    }
  }
  return out;
}

const LOG_CALL =
  /\b(?:console|logger|log|[\w$]+\s*\.\s*log|[\w$]+\s*\.\s*logger)\s*\.\s*(?:log|info|warn|warning|error|debug|trace|fatal|event|write)\s*\(|\bnew\s+[\w$]*Error\s*\(/g;
const SECRET_NAME = /[\w$]*(?:token|secret|passw(?:or)?d|api_?key|authorization|bearer|cookie)[\w$]*/i;
const BODY_NAME = /[\w$]*body[\w$]*/i;

export function secretInLog(file) {
  if (!JS_LIKE.test(file.path) || isTest(file.path) || isGenerated(file)) return [];
  const { text, lineAt } = joinedOf(file, "bare");
  const out = [];
  for (const m of text.matchAll(LOG_CALL)) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(text, open);
    const args = text.slice(open + 1, close < 0 ? text.length : close).split(GAP)[0].replace(/\bdocument\.body\b/g, "");
    const hit = SECRET_NAME.exec(args) ?? BODY_NAME.exec(args);
    if (hit) {
      out.push({ line: lineAt(m.index), rule: "no-secret-in-log", message: `a log or error call names ${hit[0].slice(0, 40)}; log an id or a count, never the value` });
    }
  }
  return out;
}

const CAP_CALL = /(?<![\w$.])(write|create|outward)\s*\(\s*(["'`])([\w.-]+)\2/g;
const GATE_NONE = /^\s*(?:["'`]none["'`]|\{[^}]*\bact\s*:\s*["'`]none["'`][^}]*\})\s*$/s;

/** The top level keys of an object literal's text, or null when it spreads another object (then the keys are not known). */
function topKeys(obj) {
  const inner = obj.trim().replace(/^\{/, "").replace(/\}$/, "");
  const keys = new Map();
  for (const part of splitTopLevel(inner)) {
    const p = part.trim();
    if (!p) continue;
    if (p.startsWith("...")) return null;
    const m = /^(?:["'`]?)([\w$-]+)(?:["'`]?)\s*(?::([\s\S]*))?$/.exec(p);
    if (m) keys.set(m[1], (m[2] ?? "").trim());
  }
  return keys;
}

export function manifestComplete(file, ctx) {
  if (!JS_LIKE.test(file.path) || !/(?:^manifests\/|\.manifest\.[mc]?[jt]s$)/.test(file.path) || isTest(file.path)) return [];
  const whole = ctx.readHead(file.path);
  if (whole === null) return [];
  const src = stripComments(whole);
  const added = new Set(file.added.map((l) => l.n));
  const out = [];
  for (const m of src.matchAll(CAP_CALL)) {
    const line = lineOfOffset(src, m.index);
    if (!added.has(line)) continue;
    const kind = m[1];
    const open = src.indexOf("(", m.index);
    const close = matchClose(src, open);
    if (close < 0) continue;
    const args = splitTopLevel(src.slice(open + 1, close));
    const opts = args[2] === undefined ? new Map() : args[2].trim().startsWith("{") ? topKeys(args[2]) : null;
    if (opts === null) continue;
    const name = m[3];
    const add = (message) => out.push({ line, rule: "manifest-complete", message: `${name}: ${message}` });
    if (kind === "outward") {
      if (!opts.has("gate")) add("an outward capability declares its gate act, gate: { act } (or act none with a reason)");
      else if (GATE_NONE.test(opts.get("gate")) && !/\breason\s*:/.test(opts.get("gate"))) add("a gate act of none needs a reason");
    }
    if (kind === "write" && !opts.has("idem")) add("a write declares idem: key, natural or none with its reason");
  }
  return out;
}
