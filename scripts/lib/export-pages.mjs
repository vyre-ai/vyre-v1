// Which pages of a web export load no script. Such a page stays blank, and expo still ends without an error.
import fs from "node:fs";
import path from "node:path";

/** @param {string} dist @returns {string[]} the pages, relative to dist; a dist with no page at all counts as one */
export function pagesWithoutScripts(dist) {
  const pages = fs
    .readdirSync(dist, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".html"))
    .sort();
  if (!pages.length) return ["(no page at all)"];
  return pages.filter((f) => !/<script\b[^>]*\bsrc=/.test(fs.readFileSync(path.join(dist, f), "utf8")));
}
