// The files waiting to be sent, as chips: a small picture for an image, name and size for the rest. Every message box draws them alike.
import { esc } from "./esc.ts";

export interface Chip {
  name: string;
  size?: number;
  /** An address of the picture itself, for an image. */
  src?: string;
}

export const PICTURE = /^image\/(png|jpeg|gif|webp)$/;
export const sizeWords = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// one address per chosen file, so a redraw does not load the picture again
const urls = new WeakMap<File, string>();

export function chipOf(file: File): Chip {
  let src = urls.get(file);
  if (!src && PICTURE.test(file.type) && typeof URL.createObjectURL === "function" && file instanceof Blob) {
    src = URL.createObjectURL(file);
    urls.set(file, src);
  }
  return { name: file.name, ...(file.size ? { size: file.size } : {}), ...(src ? { src } : {}) };
}

/** Frees the pictures of files that left the box. */
export function letGo(files: readonly File[]): void {
  for (const f of files) {
    const src = urls.get(f);
    if (!src) continue;
    URL.revokeObjectURL(src);
    urls.delete(f);
  }
}

/** `press` is the attribute the host's click table reads ("data-act" in the shell); the pressed chip carries its place in `data-k`. */
export const fileChipsHtml = (chips: readonly Chip[], press: "data-act" | "data-a", act: string): string =>
  `<div class="v-chips">${chips
    .map((c, i) => {
      const about = c.src ? `<img src="${esc(c.src)}" alt="">` : "";
      const size = !c.src && c.size ? `<small>${esc(sizeWords(c.size))}</small>` : "";
      return `<span class="v-chip${c.src ? " pic" : ""}">${about}<span>${esc(c.name)}</span>${size}<button type="button" ${press}="${esc(act)}" data-k="${i}" aria-label="Remove ${esc(c.name)}">×</button></span>`;
    })
    .join("")}</div>`;
