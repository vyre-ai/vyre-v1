// Files on the Forum screen: choosing them, showing a photo, and saving any other file. The bytes come from forum.file, which asks who may read the post each time.
import { esc } from "../esc.ts";
import { PICTURE, sizeWords } from "../file-chips.ts";
import type { Chip } from "../file-chips.ts";
import type { FileMeta, Picked, Queries } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";

export const MOST = 4;
const TOGETHER = 3 * 1024 * 1024;

/** What waits to be posted, as the shared chips take it. */
export const chipOfPicked = (p: Picked): Chip => {
  const kind = /\.(png|jpe?g|gif|webp)$/i.exec(p.name)?.[1]?.toLowerCase();
  return { name: p.name, size: p.size, ...(kind ? { src: `data:image/${kind === "jpg" ? "jpeg" : kind};base64,${p.data}` } : {}) };
};

/** What a post shows of its files: photos as photos, everything else by name. */
export function filesHtml(postId: string, files: FileMeta[] | undefined): string {
  if (!files?.length) return "";
  const at = (f: FileMeta) => `data-k="${esc(postId)}" data-f="${esc(f.fileId)}"`;
  return `<div class="f-files">${files
    .map((f) =>
      f.image
        ? `<img class="f-pic" ${at(f)} alt="${esc(f.name)}">`
        : `<button class="f-file" data-a="save" ${at(f)} title="Download"><b>${esc(f.name)}</b><span>${esc(sizeWords(f.size))}</span></button>`,
    )
    .join("")}</div>`;
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Why these cannot join the files already waiting, or "" when they can. Answers at once, before anything is read. */
export function refusal(picked: Picked[], files: File[]): string {
  if (picked.length + files.length > MOST) return `A post takes up to ${MOST} files.`;
  const total = [...picked, ...files].reduce((n, f) => n + f.size, 0);
  return total > TOGETHER ? "These files are too large. A post takes 3 MB in all." : "";
}

/** The chosen files added to those already waiting, or a sentence saying why not. */
export async function add(picked: Picked[], files: File[]): Promise<{ picked: Picked[] } | { why: string }> {
  const why = refusal(picked, files);
  if (why) return { why };
  const read = await Promise.all(files.map(async (f) => ({ name: f.name, size: f.size, data: base64(new Uint8Array(await f.arrayBuffer())) })));
  return { picked: [...picked, ...read] };
}

export function createFiles(el: HTMLElement, ctx: () => SurfaceCtx) {
  const shown = new Map<string, string>();
  const read = async (postId: string, fileId: string) =>
    (await ctx().data.get("forum.file", { postId, fileId } satisfies Queries["forum.file"]["in"])) as Queries["forum.file"]["out"] | null;
  return {
    /** Put the photos into the page that was just drawn. */
    fill(): void {
      el.querySelectorAll<HTMLImageElement>("img.f-pic").forEach((img) => {
        const k = img.dataset["k"]!,
          f = img.dataset["f"]!;
        const have = shown.get(f);
        if (have) img.src = have;
        else
          void read(k, f).then(
            (got) => {
              if (!got || !PICTURE.test(got.mime)) return;
              shown.set(f, `data:${got.mime};base64,${got.base64}`);
              el.querySelectorAll<HTMLImageElement>(`img.f-pic[data-f="${CSS.escape(f)}"]`).forEach((i) => (i.src = shown.get(f)!));
            },
            () => img.classList.add("gone"),
          );
      });
    },
    /** Save a file that is not a photo. It is always saved, never opened as a page. */
    async save(postId: string, fileId: string): Promise<void> {
      const got = await read(postId, fileId);
      if (!got) return;
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(got.base64), (c) => c.charCodeAt(0))], { type: "application/octet-stream" }));
      const a = el.ownerDocument.createElement("a");
      a.href = url;
      a.download = got.name;
      el.appendChild(a);
      a.click();
      a.remove();
      ctx().later(1000, () => URL.revokeObjectURL(url));
    },
  };
}
