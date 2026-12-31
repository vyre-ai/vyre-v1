// Which tests stop a release. Everything else runs at night (scripts/test-run.mjs --all, no --gate).
// A test goes to the night only when this file can place it as one of the night kinds. What it can not place blocks.
// To undo: take --gate out of the select step in .github/workflows/release.yml.
import path from "node:path";

const NAME = /access|auth|grant|perm|vault|secret|seal|cred|token|guest|member|tenant|isolat|sandbox|egress|consent|approv|redact|leak|backup|restore|upgrade|migrat|purge|retention|erase|spend|pay|money|idempot|outbox|audit|sign-?in|login|password|pair|csrf|ssrf|inject|secur|presence|relay|crypto|recovery|trash|delet/i;
const PLACE = /^(kernel|relay|sync|client\/tests\/crypto|modules\/(access|vault|gate|sync|tokens|backup))(\/|-)/;
const TITLE = /(?:test|it)\(\s*["'`][^\n]*\b(refused|refuses|cannot|can not|may not|secrets?|passwords?|survives?|upgrade|restore|leaks?|guest)\b/i;
// every kind of AI account behaves the same
const SAME = /^agent\/(src\/drivers|tests\/engine)|parity|steering|(claude|codex|grok|opencode|gemini|openai)[^/]*\.test\./i;
const SAME_TITLE = /(?:test|it)\(\s*["'`][^\n]*(parity|every key port|every (provider|engine|account kind)|\$\{(p\.wire|driver|provider)\})/i;
const WALK = /\.(walk|e2e)\.|(^|\/)golden\/(flows|steps)\/|[-.]walk[-.]|^testkit\//;
const SPEED = /perf|bench|shots|\.stretch\.|budget/i;
const LEFT = /^(spikes|generated)\//;
const SERVER = /startServer|bootServer|startVyred|startDaemon|bootDaemon|startSeeded|bootFlowSpace|bootSmall|startTestServer|chromium|playwright|puppeteer|withServer|testServer|serve\(|listen\(/;
const SERVER_NAME = /\.(live|browser|heavy|docker|booted)\.test\./;
const FROM = /(?:from\s+|import\(\s*)["'](\.{1,2}\/[^"']+)["']/g;

/**
 * @param {string} file repo path of a test
 * @param {string | null} text its source, null when it could not be read
 * @param {{ paths: RegExp[], add: Set<string> }} lists paths: test/gate-paths.txt; add: test/gate-add.txt
 * @returns {{ blocks: boolean, why: string }}
 */
export function gate(file, text, { paths, add }) {
  if (add.has(file)) return { blocks: true, why: "listed" };
  if (text === null) return { blocks: true, why: "unplaced" };
  if (NAME.test(file) || PLACE.test(file) || TITLE.test(text)) return { blocks: true, why: "guard" };
  const reaches = [...text.matchAll(FROM)].map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
  if ([file, ...reaches].some((f) => paths.some((re) => re.test(f)))) return { blocks: true, why: "guard-paths" };
  if (SAME.test(file) || SAME_TITLE.test(text)) return { blocks: true, why: "same-on-every-account" };
  if (WALK.test(file)) return { blocks: true, why: "walk" };
  if (LEFT.test(file)) return { blocks: false, why: "leftover" };
  if (SPEED.test(file)) return { blocks: false, why: "speed" };
  if (SERVER_NAME.test(file) || SERVER.test(text)) return { blocks: false, why: "server, not a walk" };
  if (file.startsWith("ui/")) return { blocks: false, why: "screen" };
  if (reaches.length) return { blocks: false, why: "inner piece" };
  return { blocks: true, why: "unplaced" };
}

/** @param {string[]} files @param {(file: string) => string} read */
export function blocking(files, read) {
  const text = (f) => {
    try {
      return read(f);
    } catch {
      return null;
    }
  };
  const lines = (f) => (text(f) ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const lists = { paths: lines("test/gate-paths.txt").map((l) => new RegExp(l)), add: new Set(lines("test/gate-add.txt")) };
  return files.filter((f) => gate(f, text(f), lists).blocks);
}
