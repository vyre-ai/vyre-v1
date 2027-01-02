// The view surface on real capabilities: each name of queries.ts mapped to ONE capability of the product (the shared live provider reads `maps`).
// A name with no map resolves null (a read) or refuses (an action) and is listed in GAPS.md; the surface leaves that part out and never shows the sample.
import { pagesOf, slidesOf } from "./file-words.ts";
import { tooLargeWords } from "../../Viewer/rich/limits.ts";
import { when } from "../files/view.ts";
import { isMarkdown } from "../md.ts";
import type { LiveMaps } from "../provider/types.ts";
import { signMaps } from "../sign/calls.ts";
import { maps as shareMaps } from "../share/live.ts";
import { maps as filesMaps } from "../files/live.ts";
import { sayMap } from "./say.ts";
import { whatIs } from "./file-other.ts";
import { fillGoogle } from "./file-google.ts";
import { fillSheet } from "./file-sheet.ts";
import { answerOf } from "./file-work.ts";
import type { Block, FileKindName, LivePage, Version, ViewFile } from "./types.ts";

interface FileRow {
  fileId: string;
  folderId: string;
  name: string;
  kind: string;
  mime?: string;
  size: number;
  version?: number;
  updatedAt: number;
  updatedBy: string;
}
interface ViewerData {
  file: FileRow;
  text?: string;
  pages?: number;
  previewUrl?: string;
  sheets?: { name?: string; rows?: number }[];
  snapshot?: { editVia?: string };
  canChange?: boolean;
  canEdit?: boolean;
  connected?: { viewOnly?: boolean };
}
interface VersionRow {
  versionId: string;
  n: number;
  by: string;
  at: number;
  reason?: string;
}

const KIND: Record<string, FileKindName> = {
  markdown: "doc", text: "doc", document: "doc", pdf: "pdf", spreadsheet: "sheet", presentation: "pptx", image: "image", video: "video", audio: "audio", code: "code", archive: "other",
};
const WORDS = new Set(["markdown", "text", "code"]);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const bytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** A moment as a date in words ("Thu 4 Dec"). A map holds no clock, so it cannot say "12 min ago". */
export function dated(at: number): string {
  const d = new Date(at);
  return `${DAYS[d.getDay()] ?? ""} ${d.getDate()} ${MONTHS[d.getMonth()] ?? ""}`;
}

/** The versions as told to the person looking: their own say "You" (the drawer's "jordan"), and each says how long ago on their clock. */
export function told(vers: readonly Version[], me: string, now: number): Version[] {
  return vers.map((v) => {
    if (v.at === undefined) return v;
    const today = new Date(v.at).toDateString() === new Date(now).toDateString();
    return { ...v, who: me && v.who === me ? "jordan" : v.who, ago: when(v.at, now).replace(/^Just now$/, "just now"), today };
  });
}

/** Text to blocks: a heading line becomes h1 or h2, everything else a paragraph. Set as text by the surface. */
export function blocksOf(text: string): Block[] {
  return text
    .split(/\n{1,}/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l): Block => (l.startsWith("## ") ? ["h2", l.slice(3)] : l.startsWith("# ") ? ["h1", l.slice(2)] : ["p", l]));
}

/** files.viewer_data to the file as the surface draws it. The versions come from `file.versions`; the folder's name is read by `placed`. */
export function fileOf(vd: ViewerData): ViewFile {
  const f = vd.file;
  // a page of the web is shown as the page; the server files it with code, and its words are under Edit
  const kind = /\.html?$/i.test(f.name) ? "html" : (KIND[f.kind] ?? "other");
  const out: ViewFile = {
    id: f.fileId,
    name: f.name,
    kind,
    size: bytes(f.size),
    place: "Files",
    pid: f.folderId,
    folder: true,
    vers: [{ n: 1, who: f.updatedBy, ago: dated(f.updatedAt), at: f.updatedAt, note: "Saved", today: false }],
    sg: [],
  };
  if (kind === "doc" && vd.text !== undefined) {
    if (isMarkdown(f.kind, f.name)) out.md = vd.text;
    else out.blocks = blocksOf(vd.text);
  }
  if (kind === "code" && vd.text !== undefined) {
    out.code = vd.text.split("\n");
    out.lead = "";
  }
  if (kind === "image" && vd.previewUrl) out.image = { src: vd.previewUrl, w: 0, h: 0 };
  if (kind === "html" && vd.text !== undefined) out.html = { srcdoc: vd.text };
  if (vd.canChange === false) out.readOnly = true;
  // the words as they are kept. An agent's own instructions are saved by the save that checks them (the server knows these names exactly)
  if (vd.canEdit === true && vd.text !== undefined && f.version !== undefined && WORDS.has(f.kind)) out.edit = { text: vd.text, base: f.version, ...(/^(VYRE\.md|AGENT\.md|agent\.toml)$/.test(f.name) ? { checked: true as const } : {}) };
  fillGoogle(out, vd);
  const office = /\.(docx|pptx)$/i.exec(f.name)?.[1]?.toLowerCase() as "docx" | "pptx" | undefined;
  if (office && vd.canEdit === true && f.version !== undefined && !out.google && tooLargeWords(office, f.size) === null) out.office = { kind: office, base: f.version };
  if (kind === "pptx" && vd.text !== undefined) {
    const deck = slidesOf(vd.text);
    if (deck) [out.slides, out.lead] = [deck.slides, deck.lead];
  }
  if (kind === "pdf" && vd.text !== undefined) {
    const read = pagesOf(vd.text, vd.pages);
    if (read) [out.docx, out.lead] = [read.pages, read.lead];
  }
  fillSheet(out, vd);
  if (vd.canEdit === true && f.version !== undefined && f.kind === "spreadsheet" && /\.(xlsx|csv|tsv)$/i.test(f.name) && tooLargeWords("xlsx", f.size) === null) out.cells = { base: f.version };
  // a kind with nothing here to draw it from says what it is, and is never drawn as if it had been read
  const shown = out.md ?? out.blocks ?? out.code ?? out.image ?? out.html ?? out.sheet ?? out.slides ?? out.docx;
  if (shown === undefined) {
    const is = whatIs(f);
    out.kind = "other";
    out.other = { what: is.words, google: is.google };
  }
  return out;
}

/** files.versions to the list the surface shows, newest first. `vid` is what restoring one needs. */
export function versionsOf(raw: { versions: VersionRow[] }): Version[] {
  return [...raw.versions]
    .sort((a, b) => b.n - a.n)
    .map((r) => ({ n: r.n, who: r.by, ago: dated(r.at), at: r.at, note: r.reason === "restore" ? "Brought back" : (r.reason ?? "Saved"), today: false, vid: r.versionId }));
}

/** sites.artifact_open to the page as it opens. An older server sends no versions: the page still opens. */
export function pageOf(a: { url?: string; title?: string; updatedAt?: number; versions?: LivePage["versions"] }): LivePage | null {
  return a.url ? { url: a.url, title: a.title ?? "Page", updatedAt: a.updatedAt ?? 0, versions: a.versions ?? [] } : null;
}

const ok = (): { ok: true } => ({ ok: true });

export const maps: LiveMaps = {
  get: {
    ...signMaps.get,
    ...shareMaps.get,
    ...filesMaps.get,
    "page.open": { cap: "sites.artifact_open", input: (i) => ({ artifactId: (i as { id: string }).id, idempotencyKey: crypto.randomUUID() }), out: (a) => pageOf(a as Parameters<typeof pageOf>[0]) },
    "page.changed": { cap: "sites.get", input: (i) => ({ siteId: (i as { id: string }).id }), out: (a) => ({ updatedAt: (a as { site: { updatedAt: number } }).site.updatedAt }), gone: { gone: true } },
    "file.get": { cap: "files.viewer_data", input: (i) => ({ fileId: (i as { id: string }).id }), out: (a) => fileOf(a as ViewerData) },
    "file.answer": { cap: "chat.messages.list", input: (i) => ({ threadId: (i as { thread: string }).thread, limit: 20 }), out: (a, i) => answerOf(a as Parameters<typeof answerOf>[0], (i as { seq: number }).seq) },
    "file.link": { cap: "mounts.file_link", input: (i) => ({ fileId: (i as { id: string }).id }), out: (a) => { const l = (a as { link?: { webUrl: string; openIn: string } }).link; return l ? { url: l.webUrl, app: l.openIn } : null; } },
    "file.bytes": { cap: "files.read", input: (i) => { const x = i as { id: string; offset?: number; length?: number }; return { fileId: x.id, as: "base64", ...(x.length === undefined ? {} : { offset: x.offset, length: x.length }) }; } },
    "file.versions": { cap: "files.versions", input: (i) => ({ fileId: (i as { id: string }).id }), out: (a) => versionsOf(a as { versions: VersionRow[] }) },
  },
  act: {
    ...signMaps.act,
    ...shareMaps.act,
    "file.say": sayMap,
    "file.gline": { cap: "mounts.doc_replace_text", input: (i) => { const x = i as { file: string; find: string; replace: string; key: string }; return { fileId: x.file, find: x.find, replace: x.replace, matchCase: true, idempotencyKey: x.key }; }, out: (a) => a as { replaced?: number } },
    "file.gcell": { cap: "mounts.sheet_write", input: (i) => { const x = i as { file: string; range: string; value: string; key: string }; return { fileId: x.file, range: x.range, values: [[x.value]], idempotencyKey: x.key }; }, out: ok },
    "file.write": { cap: "files.write", input: (i) => ({ fileId: (i as { file: string }).file, content: (i as { content?: unknown }).content ?? { text: (i as { text: string }).text }, baseVersion: (i as { base: number }).base }), out: ok },
    "file.save": { cap: "files.save", input: (i) => { const x = i as { file: string; text: string; base: number; acceptWarnings?: boolean }; return { fileId: x.file, text: x.text, baseVersion: x.base, ...(x.acceptWarnings ? { acceptWarnings: true } : {}) }; }, out: ok },
    "file.rename": { cap: "files.rename", input: (i) => ({ fileId: (i as { file: string }).file, name: (i as { name: string }).name }), out: ok },
    "file.move": { cap: "files.move", input: (i) => ({ fileId: (i as { file: string }).file, toFolderId: (i as { to: string }).to }), out: ok },
    "file.restore": { cap: "files.restore_version", input: (i) => ({ fileId: (i as { file: string }).file, versionId: String((i as { vid?: string }).vid ?? "") }), out: ok },
  },
};
