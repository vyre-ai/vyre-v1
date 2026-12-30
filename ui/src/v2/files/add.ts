// Putting a person's own files into one folder: small ones travel with the call, large ones go up first to a one-time address. Every file gets its own answer, so one refusal never hides the rest.
import { newKey } from "../forum/outbox.ts";
import type { SurfaceData } from "../surface.ts";
import { why } from "../why.ts";
import { fileBody } from "../file-body.ts";
import type { FileBody } from "../file-body.ts";

export type PutBlob = (path: string, bytes: Uint8Array) => Promise<void>;
export interface Added {
  added: { fileId: string; name: string }[];
  failed: { name: string; why: string }[];
}

export type Wait = (ms: number) => Promise<void>;

export const content = (data: SurfaceData, put: PutBlob | undefined, name: string, bytes: Uint8Array | Blob, mime: string, wait?: Wait): Promise<FileBody> =>
  fileBody({ slot: (input) => data.act("files.place.uploadUrl", input), put, ...(wait ? { wait } : {}) }, name, bytes, mime);

/** "plan.pdf" then "plan (2).pdf". */
const numbered = (name: string, n: number): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
};
const taken = (e: unknown): boolean => (e as { code?: string }).code === "validation.duplicate";

async function one(data: SurfaceData, put: PutBlob | undefined, folderId: string, file: File, wait?: Wait): Promise<{ fileId: string; name: string }> {
  const mime = file.type || "application/octet-stream";
  const body = await content(data, put, file.name, file, mime, wait);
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
export async function addFiles(data: SurfaceData, put: PutBlob | undefined, folderId: string, files: readonly File[], wait?: Wait): Promise<Added> {
  const out: Added = { added: [], failed: [] };
  for (const file of files) {
    try {
      out.added.push(await one(data, put, folderId, file, wait));
    } catch (e) {
      out.failed.push({ name: file.name, why: why(e, "It did not go through.") });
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
