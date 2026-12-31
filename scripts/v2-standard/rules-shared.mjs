// One way for one job (STANDARD.md): no new import of the old screens, no second copy of a shared helper, ids from lib/ids.ts, no big file grown.
import { posix } from "node:path";
import { JS_LIKE, isGenerated, isTest } from "./common.mjs";

const OLD = /^apps\/app\/src\/(?!v2\/)/;
const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
const NAMED = /^\s*export\s+(?:async\s+)?(?:function\s*\*?|const|class)\s+([A-Za-z_$][\w$]*)/;
const ONE_OF = new Set(["esc", "money", "why", "mintId"]);
const SKIP = /(?:^|\/)(?:fixtures|generated|shots-evidence|vendor|public)\/|(?:^|\/)sample\.ts$/;
export const BIG = 1000;
export const GROWTH = 30;

const exportsName = (text, name) => (text ?? "").split("\n").some((l) => NAMED.exec(l)?.[1] === name);
const lines = (text) => (text ?? "").split("\n").length - ((text ?? "").endsWith("\n") ? 1 : 0);

export function oldScreen(file) {
  if (!JS_LIKE.test(file.path) || OLD.test(file.path)) return [];
  const out = [];
  for (const l of file.added) {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(l.text)) continue;
    for (const m of l.text.matchAll(SPEC)) {
      const to = m[1].startsWith(".") ? posix.join(posix.dirname(file.path), m[1]) : m[1];
      if (OLD.test(to)) out.push({ line: l.n, rule: "no-old-screen", message: "imports an old screen (apps/app/src outside v2); it is being removed, take the 2.0 one or move the shared part to lib" });
    }
  }
  return out;
}

export function secondHelper(file, ctx) {
  if (!JS_LIKE.test(file.path) || isTest(file.path) || OLD.test(file.path)) return [];
  const out = [];
  for (const l of file.added) {
    const name = NAMED.exec(l.text)?.[1];
    if (!name) continue;
    const home = ctx.libExports?.get(name);
    if (!ONE_OF.has(name) && !(home && /[a-z][A-Z]/.test(name))) continue; // a plain word like read or plain is no sign of a copy
    if (exportsName(ctx.readBase(file.path), name)) continue;
    out.push({ line: l.n, rule: "no-second-helper", message: `a second ${name}; import the one there is${home ? ` (${home})` : ""}` });
  }
  return out;
}

export function rawId(file) {
  if (!JS_LIKE.test(file.path) || isTest(file.path) || file.path === "lib/ids.ts" || file.path.startsWith("scripts/")) return [];
  return file.added.filter((l) => /\brandomUUID\s*\(/.test(l.text) && !/^\s*(?:\/\/|\*)/.test(l.text)).map((l) => ({ line: l.n, rule: "no-raw-id", message: "take the id from lib/ids.ts (mintId or mintRecordId)" }));
}

export function growingBig(file, ctx) {
  if (file.isNew || !JS_LIKE.test(file.path) || isTest(file.path) || SKIP.test(file.path) || isGenerated(file)) return [];
  const now = lines(ctx.readHead(file.path));
  if (now <= BIG) return [];
  const before = ctx.readBase(file.path);
  if (before === null || now - lines(before) <= GROWTH) return [];
  return [{ line: file.added[0]?.n ?? 1, rule: "no-growing-big-file", message: `the file has ${now} lines and grows by ${now - lines(before)}; put the new part in a new file beside it` }];
}
