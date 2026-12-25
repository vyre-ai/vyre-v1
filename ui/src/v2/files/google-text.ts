// The words of a Google file as they are read from its export: a Doc's Markdown and a Sheet's CSV. In ui so that the app and the v2 file page read them the same way.
import { isPipeRow, isPipeRule } from "../../../../lib/html-text.ts";

/**
 * A Google Doc's Markdown as the viewer draws it: Drive escapes punctuation ("1\. Scope"), and a table is rows of pipes with a rule under the header. The escapes go, a table row reads as
 * its cells, and the rule is dropped. Headings, lists and bold stay Markdown for textToBlocks.
 */
export function docsMarkdown(text: string): string {
  return text
    .split("\n")
    .filter((l) => !isPipeRule(l))
    .map((l) =>
      isPipeRow(l)
        ? l
            .trim()
            .slice(1, -1)
            .split("|")
            .map((c) => c.trim())
            .filter((c) => c !== "")
            .join(" \u00b7 ")
        : l,
    )
    .map((l) => l.replace(/\\([\\`*_{}[\]()#+\-.!|<>~=])/g, "$1"))
    .join("\n");
}

/** CSV text to a sheet: quoted cells and doubled quotes are read; the first line is the header. Every line is a row, empty ones too. */
export function parseCsv(text: string, comma = ","): { cols: string[]; rows: string[][] } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === comma) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      // an empty line is a row of the sheet: dropping it would move every later cell up, and a typed cell would go to the wrong row
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head = [], ...body] = rows;
  return { cols: head, rows: body };
}
