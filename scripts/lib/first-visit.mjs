// What a first visit to the web export asks for, counted from the files themselves, so an export with too many files or one more wait stops where it is made (scripts/app-export.mjs).
// The page names the files of each visit (host/src/routes/app-hints.ts), so they are fetched together. A file that a part of the first screen needs and the page does not name is found only when that part runs:
// one more wait for the person. test/first-visit.perf.test.ts counts the same in a real browser.
import fs from "node:fs";
import path from "node:path";
import { VISITS, hintsFor } from "../../host/src/routes/app-hints.ts";

/** With the page's stylesheet, the runtime and the entry in it. A browser asks for six at a time on a plain connection. */
export const FILES_MOST = 8;
const short = (f) => path.posix.basename(f).replace(/-[0-9a-f]{32}(?=\.\w+$)/, "");

/** @param {string} dist @returns {{ name: string, files: string[], late: string[] }[]} for each visit the files it asks for, and those it would find out about too late */
export function firstVisits(dist) {
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]+src="(\/_expo\/[^"]+)"/g)].map((m) => m[1]);
  const styles = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
  const hints = hintsFor(dist, scripts);
  return ["door", "claim", "computer", "phone"].map((name) => {
    const named = hints?.visits[name] ?? [];
    const files = [...new Set([...styles, ...scripts, ...named])];
    const late = new Set(named.length === VISITS[name].length ? [] : VISITS[name].filter((n) => !named.some((f) => short(f) === `${n}.js`)));
    for (const f of [...scripts, ...named])
      for (const m of fs.readFileSync(path.join(dist, f), "utf8").matchAll(/\["\/_expo\/static\/js\/web\/[^\]]+"\]/g)) {
        const list = JSON.parse(m[0]);
        // the first of a list is the part itself, the others what it needs. A part in "pages" may be of any page, also one nobody opens here.
        // "first" holds only what several parts share, never a part of its own: a list that begins with it is of a part somewhere else (the chat's live data begins with the rule for who answers), and that one is asked for when it is opened.
        // test/first-visit.perf.test.ts sees in a real browser what a visit really asks for
        if (named.includes(list[0]) && !["pages.js", "first.js"].includes(short(list[0]))) for (const need of list) if (!files.includes(need)) late.add(short(need));
      }
    return { name, files, late: [...late] };
  });
}

/** What is wrong, in words. @param {ReturnType<typeof firstVisits>} visits */
export const tooMuch = (visits) =>
  visits.flatMap((v) => [
    ...(v.files.length > FILES_MOST ? [`${v.name}: ${v.files.length} files, at most ${FILES_MOST}: ${v.files.map(short).join(", ")}. Join them in apps/app/pack-files.cjs.`] : []),
    ...(v.late.length ? [`${v.name}: found too late: ${v.late.join(", ")}. Name them in FIRST (apps/app/pack-files.cjs) and VISITS (host/src/routes/app-hints.ts).`] : []),
  ]);
