// What files.create and files.write are given for a file's bytes, by every screen: the bytes themselves when they fit in the call, else an uploaded blob. The person never meets the line between the two, and a dropped line is tried again by itself.
import { DIRECT_BYTES, PART_BYTES, STREAM_BYTES, UPLOAD_BYTES } from "../../../lib/file-limits.ts";
import { toBase64 } from "./base64.ts";

export type FileBody = { base64: string } | { blobId: string };
export interface Uploading {
  /** Ask for a one-time upload address (files.upload_url). */
  slot(input: { size: number; mime: string }): Promise<unknown>;
  /** Send the bytes there; left out where this device cannot. */
  put: ((url: string, bytes: Uint8Array) => Promise<void>) | undefined;
  /** How a pause between tries passes, from the caller's clock. Without one the next try starts at once. */
  wait?: (ms: number) => Promise<void>;
  /** The person took the file away: no more pieces go, and the caller deletes what is there. */
  stopped?: () => boolean;
  /** Going up before Send: even a small file takes an upload address, so its bytes are there when Send is pressed. */
  ahead?: boolean;
}

/** The pauses before the second, third and fourth try. */
const PAUSES = [1000, 3000, 8000];
/** A big file has more to lose, so a piece of it waits out a longer break in the line. */
const PIECE_PAUSES = [...PAUSES, 20000, 30000];

/** Signed out, not allowed or refused as it is: asking again gets the same answer. */
const final = (e: unknown): boolean =>
  /^(auth|authz|validation|policy|permission)\./.test(String((e as { code?: unknown } | null)?.code ?? "")) ||
  /over the size limit|signed out/i.test(String((e as { message?: unknown } | null)?.message ?? ""));

/** "26 MB", rounded up so a file just over the limit never reads as under it. */
const megabytes = (n: number): string => `${Math.ceil((n / 1024 / 1024) * 10) / 10} MB`;

async function tried<T>(up: Uploading, pauses: readonly number[], run: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await run();
    } catch (e) {
      const ms = pauses[n];
      if (ms === undefined || final(e)) throw e;
      await up.wait?.(ms);
    }
  }
}

/** `source` is the bytes, or the picked file itself: a big file is then read a piece at a time and never held whole. */
export async function fileBody(up: Uploading, name: string, source: Uint8Array | Blob, mime: string): Promise<FileBody> {
  const size = source instanceof Uint8Array ? source.length : source.size;
  const read = async (from: number, to: number): Promise<Uint8Array> =>
    source instanceof Uint8Array ? source.subarray(from, to) : new Uint8Array(await source.slice(from, to).arrayBuffer());
  const whole = async (): Promise<Uint8Array> => (source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer()));
  if (size <= DIRECT_BYTES && !(up.ahead && up.put && size > 0)) return { base64: toBase64(await whole()) };
  if (size > STREAM_BYTES) throw new Error(`${name} is ${megabytes(size)}. Files up to ${megabytes(STREAM_BYTES)} can be sent.`);
  const put = up.put;
  if (!put) throw new Error(`${name} cannot be sent from this device.`);
  const slot = async (): Promise<{ url: string; blobId: string }> => (await up.slot({ size, mime })) as { url: string; blobId: string };
  if (size <= UPLOAD_BYTES) {
    const bytes = await whole();
    // a new address each time: one that was half used cannot be told from one that was never used
    return tried(up, PAUSES, async () => {
      const at = await slot();
      await put(at.url, bytes);
      return { blobId: at.blobId };
    });
  }
  // one address for every piece: the server keeps the pieces it has, so a cut line costs only the piece it was on
  const at = await tried(up, PAUSES, slot);
  for (let n = 0; n * PART_BYTES < size && !up.stopped?.(); n++) {
    const piece = await read(n * PART_BYTES, Math.min(size, (n + 1) * PART_BYTES));
    await tried(up, PIECE_PAUSES, () => put(`${at.url}&part=${n}`, piece));
  }
  return { blobId: at.blobId };
}
