// The shapes the view surface reads. Every string in here is outside text: it is set as text, never as markup.
// `{{n}}` inside a text marks where suggestion n changes it (old text struck, new text marked).

import type { GoogleApp } from "../files/google-kind.ts";

export type FileKindName = "doc" | "pdf" | "sheet" | "image" | "docx" | "pptx" | "video" | "audio" | "code" | "html" | "other";

export interface Version {
  n: number;
  who: string; // an agent id, or "jordan" for the signed-in person
  ago: string; // said in words: "12 min ago", "Yesterday", "Thu 4 Dec"
  note: string;
  today: boolean;
  /** When, in ms, where the server says: the screen words it against its own clock. */
  at?: number;
  vid?: string; // the product's id of this version, what restoring it needs
  lvl?: number; // which draw of a document this version shows (pricing.md keeps prices by version)
}

/** One version of a published page: who changed it, with which model, when and what. */
export interface PageVersion {
  n: number;
  by: string;
  byName?: string;
  model?: string;
  at: number;
  note?: string;
}

/** A published page as it opens: the address made for this person, and its versions, newest first. */
export interface LivePage {
  title: string;
  url: string;
  updatedAt: number;
  versions: PageVersion[];
}

export interface Suggestion {
  n: number;
  agent: string;
  from?: string;
  to?: string;
  why: string;
  crop?: 1; // accepting it crops the picture to 16 by 9
}

export type Block = ["h1" | "h2" | "p", string];
export interface Cell {
  v: string;
  f: string; // how the value was made, said in words
}
/** One line of a Google Doc. */
export interface GoogleLine {
  tag: "h1" | "h2" | "p" | "li";
  text: string;
  plain: boolean; // only plain words can be changed from here
  mark?: string; // a list line's bullet or number
}
export interface SheetTab {
  name: string;
  head: string[];
  rows: Cell[][];
}
export interface InvoiceRow {
  client: string;
  amount: number;
  line: string;
}
export interface DocxPara {
  tag: "h1" | "h2" | "p";
  text: string;
  note?: { agent: string; text: string };
}
export interface Slide {
  t: string;
  b: string[];
  title?: 1;
  note: string;
}
export type MediaLine = [at: number, speaker: string, text: string];

export interface ViewFile {
  id: string;
  name: string;
  kind: FileKindName;
  size: string;
  place: string;
  pid: string; // the project the place opens, or the folder when `folder` is set
  folder?: true;
  readOnly?: true; // the person may open it but not rename or move it
  /** the whole text and the version it is from, where this person may change the words here */
  edit?: { text: string; base: number; /** an agent's own instructions: checked before they are saved */ checked?: true };
  /** the version of a Word or PowerPoint file, where this person may change it here */
  office?: { kind: "docx" | "pptx"; base: number };
  /** the version of an Excel or CSV file, where this person may change its cells here */
  cells?: { base: number };
  vers: Version[]; // newest first
  sg: Suggestion[];
  lead?: string; // one quiet line under the head (pdf, video, audio)
  md?: string; // doc written in Markdown, drawn by md.ts
  blocks?: Block[]; // doc
  blocksAt?: Record<number, Block[]>; // doc whose text depends on the version looked at
  places?: [name: string, text: string][]; // "It shows in six places"
  pdf?: { title: string; sub: string; invoices: InvoiceRow[]; footer: string; pages: number };
  docx?: DocxPara[][];
  slides?: Slide[];
  media?: { len: number; start: number; lines: MediaLine[]; names?: [string, string] };
  code?: string[];
  sheet?: { tabs: SheetTab[]; accepted?: SheetTab[]; hint?: string; real?: true };
  /** a Google file shown from its export; `edit` when Drive lets this person change it */
  google?: { app: GoogleApp; edit: boolean; lines?: GoogleLine[]; link?: { url: string; app: string } };
  /** w and h are 0 until the picture has been read */
  image?: { src: string; w: number; h: number; crop?: { y: number; h: number } };
  html?: { srcdoc?: string; url?: string};
  other?: { what: string; google: boolean; link?: { url: string; app: string } }; // a file the page has no content for
}

/* ---------- the canvas ---------- */
/** A question a block asks the owner (the Needs you list). */
export interface BlockAsk {
  q: string;
  go: string;
  yes: string;
  no: string;
  yesDone: string;
  noDone: string;
}
/** What a block carries. Each block type reads its own fields; the rest are absent. */
export interface BlockData {
  ask?: BlockAsk;
  big?: string;
  cap?: string;
  cols?: unknown[];
  day?: string;
  done?: string;
  first?: string;
  frac?: number;
  fmt?: string;
  hi?: number;
  label?: string;
  left?: number;
  lines?: string[];
  link?: [string, string, string];
  lo?: number;
  lw?: number | string;
  marks?: unknown[];
  n?: number;
  of?: number;
  pace?: string;
  pre?: string;
  rows?: unknown[];
  size?: string;
  sub?: string;
  target?: number;
  tl?: string;
  unit?: string;
  vals?: number[];
  words?: string;
}

export interface CBlock {
  id: string;
  t: string;
  w: number;
  title: string;
  src: string;
  open?: [kind: string, id: string];
  by?: string;
  aside?: string;
  small?: 1;
  kw?: string; // a regex source: what a sentence must say to bring the block back
  d: BlockData;
}
export interface Ad {
  id: string;
  n: string;
  cpl: number;
  st: string;
  video: 0 | 1;
  art: string;
  leads: number;
  head: string;
  why: string;
  spent: number; // yesterday, dollars
  body: string;
}
export interface CanvasPage {
  id: string;
  by: string;
  name: string;
  title: string;
  request?: string;
  blocks: Record<string, Omit<CBlock, "id">>;
  views: Record<string, string[]>; // a person's view: block ids in order
  pool: Record<string, string[]>; // blocks that can be asked back, by "page|person"
  ads?: Ad[];
  names?: Record<string, string>; // "Your view", "Priya's view"
}
export interface CanvasKit {
  kit: [type: string, name: string, what: string][];
  rules: string[];
  samples: Record<string, Omit<CBlock, "id">>;
  ads: Ad[];
}
