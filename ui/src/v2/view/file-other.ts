// A file the page has no content for: it says what the file is, and gives it to the person. Nothing here is a guess: the words come from the file's own type and name.
import { GOOGLE_KIND_WORD, googleAppOf } from "../files/google-kind.ts";
import { esc, safeHref } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import { closestEl } from "./dom.ts";
import type { ViewFile } from "./types.ts";
import { fromBase64 } from "../base64.ts";
import { PART_BYTES } from "../../../../lib/file-limits.ts";

const BY_END: Readonly<Record<string, string>> = {
  pdf: "a PDF", zip: "a zip file", doc: "a Word document", docx: "a Word document", xls: "an Excel sheet", xlsx: "an Excel sheet", ppt: "a PowerPoint", pptx: "a PowerPoint",
  png: "a picture", jpg: "a picture", jpeg: "a picture", gif: "a picture", webp: "a picture", mp4: "a video", mov: "a video", webm: "a video", mp3: "a recording", wav: "a recording", m4a: "a recording",
};
const EXPORT_END: Readonly<Record<string, string>> = { "text/markdown": "md", "text/plain": "txt", "text/csv": "csv", "application/pdf": "pdf", "image/png": "png" };

const endOf = (name: string): string => (name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "");

/** What the file is, in words: "Google Doc", "a zip file". */
export function whatIs(file: { name: string; kind: string; mime?: string | undefined }): { words: string; google: boolean } {
  const app = googleAppOf(file);
  if (app) return { words: GOOGLE_KIND_WORD[app], google: true };
  if (file.kind === "google_native") return { words: "Google file", google: true };
  const end = endOf(file.name);
  return { words: BY_END[end] ?? (/^[a-z0-9]{1,8}$/.test(end) ? `a .${end} file` : "a file of a kind Vyre does not know"), google: false };
}

export function otherHtml(f: ViewFile): string {
  const o = f.other;
  const words = o?.google ? `This is a ${o.what}.` : o ? `This is ${o.what}, ${f.size}.` : "";
  const link = o?.link ? safeHref(o.link.url) : null;
  const open = link ? ` <a class="w" href="${esc(link)}" target="_blank" rel="noopener">Open in ${esc(o!.link!.app)}</a>` : "";
  return `<p class="oth">${esc(words)} Vyre can not show it here yet.</p><p class="oth"><span role="button" tabindex="0" class="w" data-a="download">Download</span>${open}</p><p class="oth" role="status" data-got></p>`;
}

/** The provider's own address for the file, when it has one. With none the page shows Download only. */
export async function withLink(ctx: SurfaceCtx, f: ViewFile): Promise<ViewFile> {
  if (!f.other && !f.google) return f;
  const link = (await ctx.data.get("file.link", { id: f.id }).catch(() => null)) as { url: string; app: string } | null; // standard-ok: no address, no link
  if (!link) return f;
  return f.google ? { ...f, google: { ...f.google, link } } : { ...f, other: { ...f.other!, link } };
}

interface Got { base64?: string; mime?: string; size?: number }

/** The whole file, asked for a piece at a time: a big one does not fit in one answer. */
export async function wholeFile(ctx: SurfaceCtx, id: string): Promise<{ parts: Uint8Array<ArrayBuffer>[]; mime: string } | null> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let offset = 0; ; ) {
    const got = (await ctx.data.get("file.bytes", { id, offset, length: PART_BYTES }).catch(() => null)) as Got | null; // standard-ok: the caller says it on the page
    if (typeof got?.base64 !== "string") return null;
    const part = fromBase64(got.base64) as Uint8Array<ArrayBuffer>;
    parts.push(part);
    offset += part.length;
    if (part.length < PART_BYTES || offset >= (got.size ?? 0)) return { parts, mime: got.mime ?? "" };
  }
}

async function download(el: HTMLElement, ctx: SurfaceCtx, f: ViewFile): Promise<void> {
  const say = (words: string): void => {
    const at = el.querySelector("[data-got]");
    if (at) at.textContent = words;
  };
  say("");
  const got = await wholeFile(ctx, f.id);
  if (!got) return say("That did not download. Try again.");
  const url = URL.createObjectURL(new Blob(got.parts, { type: "application/octet-stream" }));
  const a = el.ownerDocument.createElement("a");
  a.href = url;
  // a Google file comes down as its export, so the name says which kind that is
  const end = f.other?.google ? EXPORT_END[got.mime] : undefined;
  a.download = end && endOf(f.name) !== end ? `${f.name}.${end}` : f.name;
  el.appendChild(a);
  a.click();
  a.remove();
  ctx.later(1000, () => URL.revokeObjectURL(url));
}

export function bindOther(el: HTMLElement, ctx: () => SurfaceCtx, f: ViewFile, signal: AbortSignal): void {
  if (!f.other) return;
  const press = (e: Event): void => {
    if (!closestEl(e.target, '[data-a="download"]')) return;
    if (e.type === "keydown" && (e as KeyboardEvent).key !== "Enter" && (e as KeyboardEvent).key !== " ") return;
    e.preventDefault();
    void download(el, ctx(), f);
  };
  el.addEventListener("click", press, { signal });
  el.addEventListener("keydown", press, { signal });
}
