// What splits the cells of a text sheet. Excel saves a CSV with semicolons where the comma is the decimal point. The page, the agents and import all ask here, so they read a file the same way.

/** The delimiter a text uses most outside quotes in its first lines: comma, semicolon, tab or pipe. */
export function detectDelimiter(text: string): string {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r\n|\n|\r/)
    .slice(0, 10)
    .filter((l) => l !== "");
  let best = ",",
    bestScore = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => {
      let n = 0,
        q = false;
      for (const ch of l) {
        if (ch === '"') q = !q;
        else if (ch === d && !q) n++;
      }
      return n;
    });
    if (counts.length === 0 || counts[0] === 0) continue;
    // a delimiter that gives every line the same number of cells is the one
    const same = counts.every((c) => c === counts[0]);
    const score = (same ? 1000 : 0) + (counts[0] ?? 0);
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** The delimiter of a file by its name and text: a TSV is split by tabs whatever its cells hold. */
export function delimiterOf(name: string, text: string): string {
  return name.toLowerCase().endsWith(".tsv") ? "\t" : detectDelimiter(text);
}
