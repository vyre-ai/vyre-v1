// Every press in Vyre 2.0 that still opens a page of the app as it was (ui/src/v2/older.ts), as "file id", with "x2" behind it when the file has two. The list in old-pages.txt may only get shorter.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const FOLDERS = ["ui/src/v2", "apps/app/src/v2"];
/** These two say where an old page is; they do not ask for one. */
const DOOR = new Set(["ui/src/v2/older.ts", "apps/app/src/v2/older.ts", "apps/app/src/v2/front.ts"]);
/** The old places, as an address written straight into a screen. */
const ADDRESS = /["'`]\/(console|settings|chat|mail|files|records|vault|automations|sites|forms|calendar|tasks|inbox)(?=[?#"'`])/g;
const ID = /["'`]([a-z][a-z-]*)(?:(:)\$\{[^`]*)?["'`]/g;

/** The words between the bracket at `from` and the one that closes it. */
function inside(text: string, from: number): string {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(from + 1, i);
  }
  return text.slice(from + 1);
}

/** The ids of older.ts itself: what can be asked for at all. */
export function idsOf(older: string): Set<string> {
  const type = /export type OlderId =([\s\S]*?);/.exec(older)?.[1] ?? "";
  return new Set([...type.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(ID)].map((m) => `${m[1]}${m[2] ?? ""}`));
}

/** How often a file asks for each old page. Counted by place in the text, so one press inside two calls is one press. */
export function asksIn(file: string, text: string, ids: ReadonlySet<string>): Map<string, number> {
  const asks = new Map<string, number>();
  if (DOOR.has(file) || /\.test\.tsx?$/.test(file)) return asks;
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const found = new Map<number, string>();
  const read = (part: string, from: number): void => {
    for (const m of part.matchAll(ID)) {
      const id = `${m[1]}${m[2] ?? ""}`;
      if (ids.has(id)) found.set(from + m.index, id);
    }
  };
  for (const call of code.matchAll(/\b(?:job|oldLine|olderLine|openOld|elsewhere|oldPage|older(?:\?\.)?)\(/g)) {
    const from = call.index + call[0].length;
    read(inside(code, from - 1), from);
  }
  // a name or a table that holds old pages: const TO: OlderId = "people", or the "Go to" menu's OLD_SECTIONS
  for (const m of code.matchAll(/\b(?:const|let)\s+\w+\s*:(?:[^=;]|=>)*?\bOlderId\b(?:[^=;]|=>)*=(?!>)([^;]*)/g))
    read(m[1]!, m.index + m[0].length - m[1]!.length);
  for (const m of code.matchAll(/["'`][a-z][a-z-]*["'`]\s+as\s+OlderId\b/g)) read(m[0], m.index);
  // a button that uses a ready-made press
  for (const tag of code.matchAll(/<[a-z]+ [^<]*?data-(?:a=\\?"older|act=\\?"more-job)\\?"[^<]*/g))
    for (const m of tag[0].matchAll(/data-(?:id|k)=\\?"([a-z][a-z-]*:?)/g)) if (ids.has(m[1]!)) found.set(tag.index + m.index, m[1]!);
  for (const m of code.matchAll(ADDRESS)) found.set(m.index, `/${m[1]}`);
  // a list of old places drawn as links with ?old
  if (code.includes("?old")) {
    const names = [...code.matchAll(/\[\s*["']([a-z]+)["']\s*,\s*["'][^"']*["']\s*,\s*["'][^"']*["']\s*\]/g)];
    for (const m of names) found.set(m.index, `/${m[1]}?old`);
    if (names.length === 0) for (const m of code.matchAll(/\?old\b/g)) found.set(m.index, "?old");
  }
  // a ready-made list of old pages: when more than one window uses it, each use is counted
  for (const list of code.matchAll(/\b(?:const|let)\s+(\w+)\s*(?::[^=;]*)?=\s*(\[[^;]*)/g)) {
    const from = list.index + list[0].length - list[2]!.length;
    if (![...found.keys()].some((at) => at >= from && at < from + list[2]!.length)) continue;
    const uses = [...code.matchAll(new RegExp(`(?<!["'\`])\\b${list[1]}\\b`, "g"))].filter((use) => use.index < list.index || use.index >= from);
    if (uses.length > 1) for (const use of uses) found.set(use.index, `list:${list[1]}`);
  }
  for (const id of found.values()) asks.set(`${file} ${id}`, (asks.get(`${file} ${id}`) ?? 0) + 1);
  return asks;
}

/** The lines of old-pages.txt: "file id", or "file id x2". */
export function listedIn(text: string): Map<string, number> {
  const list = new Map<string, number>();
  for (const l of text.split("\n")) {
    if (l === "" || l.startsWith("#")) continue;
    const m = /^(.*?)(?: x(\d+))?$/.exec(l)!;
    list.set(m[1]!, Number(m[2] ?? 1));
  }
  return list;
}

export const line = (ask: string, times: number): string => (times > 1 ? `${ask} x${times}` : ask);

/** What `a` has more of than `b`. */
export const moreThan = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): string[] =>
  [...a].filter(([ask, times]) => times > (b.get(ask) ?? 0)).map(([ask, times]) => `${line(ask, times)} (against ${b.get(ask) ?? 0})`);

export function oldPages(root: string): { asks: Map<string, number>; ids: Set<string> } {
  const ids = idsOf(readFileSync(join(root, "ui/src/v2/older.ts"), "utf8"));
  const asks = FOLDERS.flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => [...asksIn(`${folder}/${f}`, readFileSync(join(root, folder, f), "utf8"), ids)]),
  );
  return { asks: new Map(asks.sort(([a], [b]) => (a < b ? -1 : 1))), ids };
}
