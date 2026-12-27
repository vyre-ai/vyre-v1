// Putting a person's own files into one folder: small ones travel with the call, large ones go up first to a one-time address. Every file gets its own answer, so one refusal never hides the rest.
import { newKey } from "../forum/outbox.ts";
import type { SurfaceData } from "../surface.ts";

/** The store's limit for one file (files.upload_url). */
export const MAX_FILE = 25 * 1024 * 1024;
/** Up to this a file is sent inside the call itself. */
const INLINE = 192 * 1024;

export type PutBlob = (path: string, bytes: Uint8Array) => Promise<void>;
export interface Added {
  added: { fileId: string; name: string }[];
  failed: { name: string; why: string }[];
}

const base64 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function content(data: SurfaceData, put: PutBlob | undefined, bytes: Uint8Array, mime: string): Promise<{ base64: string } | { blobId: string }> {
  if (bytes.length <= INLINE) return { base64: base64(bytes) };
  if (!put) throw new Error("This file is too large to add here.");
  const slot = (await data.act("files.place.uploadUrl", { size: bytes.length, mime })) as { url: string; blobId: string };
  await put(slot.url, bytes);
  return { blobId: slot.blobId };
}

/** "plan.pdf" then "plan (2).pdf". */
const numbered = (name: string, n: number): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
};
const sentence = (e: unknown): string => (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : "It did not go through.");
const taken = (e: unknown): boolean => (e as { code?: string }).code === "validation.duplicate";

async function one(data: SurfaceData, put: PutBlob | undefined, folderId: string, file: File): Promise<{ fileId: string; name: string }> {
  if (file.size > MAX_FILE) throw new Error("It is larger than 25 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = file.type || "application/octet-stream";
  const body = await content(data, put, bytes, mime);
  for (let n = 1; ; n++) {
    const name = n === 1 ? file.name : numbered(file.name, n);
    try {
      const r = (await data.act("files.place.create", { folderId, name, content: body, mime, idempotencyKey: newKey() })) as { file?: { fileId: string; name: string } };
      return { fileId: r.file?.fileId ?? "", name: r.file?.name ?? name };
    } catch (e) {
      if (!taken(e) || n >= 9) throw e;
    }
  }
}

/** One after the other: a person adding many large files is not asked to hold them all at once. */
export async function addFiles(data: SurfaceData, put: PutBlob | undefined, folderId: string, files: readonly File[]): Promise<Added> {
  const out: Added = { added: [], failed: [] };
  for (const file of files) {
    try {
      out.added.push(await one(data, put, folderId, file));
    } catch (e) {
      out.failed.push({ name: file.name, why: sentence(e) });
    }
  }
  return out;
}

/** What the screen says afterwards. Plain text: the caller escapes it. */
export function said(r: Added, where: string): string {
  const ok = r.added.length === 0 ? "" : `Added ${r.added.length === 1 ? r.added[0]!.name : `${r.added.length} files`}${where ? ` to ${where}` : ""}.`;
  const bad = r.failed.length === 0 ? "" : `${r.failed.length === 1 ? r.failed[0]!.name : `${r.failed.length} files`} could not be added. ${r.failed[0]!.why}`;
  return [ok, bad].filter(Boolean).join(" ");
}
