// A deck or a PDF added to Files, drawn from the words the server reads out of it (previews.text, one page per "\f"). The design is not drawn, and the line above it says so.
import type { DocxPara, Slide } from "./types.ts";

const PAGES = 50;
const SLIDES = 200;

const plain = (s: string): string =>
  s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|[^\\*])\*(\S(?:[^*]*\S)?)\*/g, "$1$2").replace(/\\([\\*_|[\]#])/g, "$1");

/** "# Slide 2: Title", then the words, then "Notes: ..." (modules/previews/handlers/ooxml.ts). */
function slide(page: string, i: number): Slide {
  const [head = "", ...rest] = page.trim().split("\n");
  const titled = /^# Slide \d+(?:: (.*))?$/.exec(head);
  const body = titled ? rest : [head, ...rest];
  const noted = body.findIndex((l) => l.startsWith("Notes: "));
  const b = (noted < 0 ? body : body.slice(0, noted))
    .map((l) => l.trim())
    .filter((l) => l !== "" && !/^\|[\s:|-]+\|$/.test(l))
    .map((l) => (l.startsWith("|") ? l.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim()).join("  ·  ") : l.replace(/^- /, "")))
    .map(plain);
  const note = noted < 0 ? "" : [body[noted]!.slice(7), ...body.slice(noted + 1)].join(" ").trim();
  return { t: plain(titled?.[1] ?? `Slide ${i + 1}`), b, note, ...(i === 0 && b.length <= 2 ? { title: 1 as const } : {}) };
}

export function slidesOf(text: string): { slides: Slide[]; lead: string } | null {
  if (!text.trim()) return null;
  // previews.text runs the pages together, so a slide is found by its heading
  const all = text.split(/\f|\n+(?=# Slide \d+(?::|\n|$))/);
  const n = `${all.length} slide${all.length === 1 ? "" : "s"}`;
  return {
    slides: all.slice(0, SLIDES).map(slide),
    lead: `${all.length > SLIDES ? `The first ${SLIDES} of ${n}` : n}. The words are shown, not the design. Download it to see it as it was made.`,
  };
}

export function pagesOf(text: string, count?: number): { pages: DocxPara[][]; lead: string } | null {
  const all = text.split("\f");
  while (all.length && !all[all.length - 1]!.trim()) all.pop(); // pdftotext ends each page, the last one too, with a form feed
  if (!all.some((p) => p.trim())) return null; // a scan has no words: it is said to be a PDF, and is never drawn as empty pages
  const total = Math.max(count ?? 0, all.length);
  return {
    pages: all.slice(0, PAGES).map((p) => p.split(/\n\s*\n/).map((b) => b.replace(/\s+/g, " ").trim()).filter(Boolean).map((t): DocxPara => ({ tag: "p", text: t }))),
    lead: `${total > PAGES ? `The first ${PAGES} of ${total} pages` : `${total} page${total === 1 ? "" : "s"}`}. The words are shown, not the layout. Download it to see it as it was made.`,
  };
}
