// A picked file starts going up at once, so Send has little left to do. Nothing is filed until Send; a file taken away again is deleted on the server.
import { DIRECT_BYTES, STREAM_BYTES } from "../../../lib/file-limits.ts";
import { fileBody } from "./file-body.ts";
import type { Uploading } from "./file-body.ts";
import type { SurfaceCtx } from "./surface.ts";

interface Early {
  blob: Promise<string | null>;
  wait: Uploading["wait"];
  taken: boolean;
}
const early = new WeakMap<object, Early>();

export function startUploads(files: readonly File[], up: Uploading): void {
  for (const file of files) {
    if (early.has(file) || !up.put || file.size <= DIRECT_BYTES || file.size > STREAM_BYTES) continue;
    const e: Early = { blob: Promise.resolve(null), wait: up.wait, taken: false };
    e.blob = fileBody({ ...up, stopped: () => e.taken }, file.name, file, file.type || "application/octet-stream")
      // a failure is not said here: Send tries again and says why if that fails too
      .then((body) => ("blobId" in body ? body.blobId : null))
      .catch(() => null);
    early.set(file, e);
  }
}

/** The blob a picked file already went up as, or null when it has to go up now. `wait`: the pause its screen gave. */
export async function uploaded(file: object): Promise<{ blobId: string | null; wait: Uploading["wait"] }> {
  const e = early.get(file);
  return { blobId: e ? await e.blob : null, wait: e?.wait };
}

/** The file is filed, or its blob is gone: forget what was sent early. */
export function spent(file: object): void {
  const e = early.get(file);
  if (e) e.blob = Promise.resolve(null);
}

export function dropUploads(files: readonly File[], drop: (blobId: string) => Promise<unknown>): void {
  for (const file of files) {
    const e = early.get(file);
    if (!e) continue;
    early.delete(file);
    e.taken = true;
    // a delete that does not arrive is done by the server after a day
    void e.blob.then((blobId) => (blobId ? drop(blobId) : null)).catch(() => null);
  }
}

/** For a screen: the upload goes through its own data, and pauses on its own clock. */
export function pickedUp(ctx: SurfaceCtx, files: readonly File[]): void {
  startUploads(files, {
    slot: (input) => ctx.data.act("files.place.uploadUrl", input),
    put: ctx.putBlob,
    wait: pauseOn(ctx),
  });
}

export const pauseOn =
  (ctx: SurfaceCtx) =>
  (ms: number): Promise<void> =>
    new Promise((done) => void ctx.later(ms, () => done()));

export const takenAway = (ctx: SurfaceCtx, files: readonly File[]): void =>
  dropUploads(files, (blobId) => ctx.data.act("files.place.uploadDrop", { blobId }));
