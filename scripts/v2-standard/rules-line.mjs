// Rules that read one added line at a time: no-any, no-ts-ignore, no-default-export, no-raw-effect, no-raw-clock, no-console, no-todo.
import { JS_LIKE, TS, CSS, isTest, isUiV2, word } from "./common.mjs";
import { rowsOf } from "./scan.mjs";

const ANY = [/:\s*any\b/, /\bas\s+any\b/, /<\s*any\s*[,>[]/, /,\s*any\s*[>,)\]]/, /\bany\[\]/];
const IGNORE = new RegExp(word("@ts-", "ignore") + "|" + word("@ts-", "nocheck"));
const EXPECT = new RegExp(word("@ts-", "expect-error") + "(.*)$");
const TODO = new RegExp("\\b(?:" + word("TO", "DO") + "|" + word("FIX", "ME") + "|" + word("X", "XX") + ")\\b");
const DEFAULT_EXPORT = [/^\s*export\s+default\b/, /\bexport\s*\{[^}]*\bas\s+default\b/];
/** A default export the tooling needs: manifests are loaded by name, config files and expo-router pages are loaded by their default. */
const DEFAULT_OK = /(?:^manifests\/|\.config\.[mc]?[jt]s$|^apps\/[^/]+\/app\/)/;

const NET_MODULES =
  "net|tls|http|https|http2|dgram|dns|child_process|worker_threads|cluster|undici|ws|cross-spawn|execa|imapflow|nodemailer|playwright-core|playwright|node-fetch|axios|got";
const DB_MODULES =
  "sqlite|better-sqlite3|sqlite3|pg|postgres|mysql|mysql2|libsql|@libsql/client|mongodb|redis|ioredis|drizzle-orm|kysely|knex|typeorm|@supabase/supabase-js";
const IMPORT_BAN = new RegExp(
  "(?:\\bfrom|\\bimport|\\brequire)\\s*\\(?\\s*[\"'](?:node:)?(" + NET_MODULES + "|" + DB_MODULES + ")(?:/[^\"']*)?[\"']",
);
const GLOBAL_BAN = [
  [/(?<![.\w$])(?:(?:globalThis|window|self)\s*\.\s*)?fetch\s*\(/, "fetch"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/(?<![.\w$])WebSocket\b/, "WebSocket"],
  [/(?<![.\w$])EventSource\b/, "EventSource"],
  [/\bsendBeacon\s*\(/, "sendBeacon"],
  [/(?<![.\w$])(?:(?:globalThis|window|self)\s*\.\s*)?(localStorage|sessionStorage|indexedDB)\b/, "storage"],
  [/\bnew\s+(?:DatabaseSync|Database)\s*\(/, "a database handle"],
];

const CLOCK = [
  [/\bDate\s*\.\s*now\s*\(/, word("Date.", "now()"), "read the kernel clock"],
  [/\bnew\s+Date\s*\(\s*\)/, word("new Da", "te() with no argument"), "read the kernel clock"],
  [/\bMath\s*\.\s*random\s*\(/, "Math.random()", "take an id from the kernel id source"],
  [/\bsetInterval\s*\(/, "setInterval", "use the kernel scheduler, not a timer"],
  [/\bsetTimeout\s*\(\s*(?:[A-Za-z_$][\w$]*|async)\b(?!\s*\()/, "setTimeout used to wait", "wait on the test clock or an event, not a timer"],
  [/\bnew\s+Promise\b[^\n]*\bsetTimeout\b/, "setTimeout used to wait", "wait on the test clock or an event, not a timer"],
];
const CONSOLE = /\bconsole\s*\.\s*(?:log|warn|error|info|debug|trace)\s*\(/;
const CONSOLE_OK = /^(?:scripts|tools|spikes|ci|golden|perf|shots-evidence)\//;
const CLOCK_OWNER = /^kernel\/src\/clock\//;

/** Where the effect rule applies. `skip` is true for a modules file the door's own baseline lists (B9 counts those). */
function effectScope(path, ctx) {
  if (isTest(path) || CSS.test(path) || !JS_LIKE.test(path)) return null;
  if (isUiV2(path)) return "surface";
  if (path.startsWith("modules/")) return ctx.ioBaseline.has(path) ? null : "module";
  return null;
}

export function lineRules(file, ctx) {
  const out = [];
  const p = file.path;
  const js = JS_LIKE.test(p);
  const ts = TS.test(p);
  const test = isTest(p);
  const scope = effectScope(p, ctx);
  const clockOn = js && !test && !CLOCK_OWNER.test(p);
  const consoleOn = js && !test && !CONSOLE_OK.test(p);
  const defaultOn = js && file.isNew && !DEFAULT_OK.test(p);
  const todoOn = (js || CSS.test(p) || /\.(?:html|sh)$/.test(p)) && !p.startsWith("scripts/v2-standard");
  for (const row of rowsOf(file)) {
    const add = (rule, message) => out.push({ line: row.n, rule, message });
    if (ts && ANY.some((re) => re.test(row.bare))) add("no-any", "use unknown and narrow it, or a real type");
    if (js) {
      if (IGNORE.test(row.raw)) add("no-ts-ignore", "fix the type; a suppression comment is not allowed");
      const m = EXPECT.exec(row.raw);
      if (m && !/\w/.test(m[1].replace(/\*\/.*$/, ""))) add("no-ts-ignore", "an expect-error comment needs its reason after it on the same line");
    }
    if (defaultOn && DEFAULT_EXPORT.some((re) => re.test(row.bare))) add("no-default-export", "use a named export");
    if (scope) {
      const imp = IMPORT_BAN.exec(row.code);
      if (imp) add("no-raw-effect", `imports ${imp[1]}; ${scope === "surface" ? "act through ctx.data.act" : "go through the door"}`);
      for (const [re, name] of GLOBAL_BAN) {
        if (!re.test(row.bare)) continue;
        add("no-raw-effect", `uses ${name}; ${scope === "surface" ? "act through ctx.data.act" : "go through the door"}`);
      }
    }
    if (clockOn) {
      for (const [re, name, fix] of CLOCK) {
        if (re.test(row.bare)) {
          add("no-raw-clock", `${name}; ${fix}`);
          break;
        }
      }
    }
    if (consoleOn && CONSOLE.test(row.bare)) add("no-console", "log through the log module, not console");
    if (todoOn && TODO.test(row.raw)) add("no-todo", "write it under Gaps or Wanted in the ledger, not in code");
  }
  return out;
}
