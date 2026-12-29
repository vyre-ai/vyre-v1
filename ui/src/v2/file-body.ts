// What files.create and files.write are given for a file's bytes, by every screen: the bytes themselves when they fit in the call, else an uploaded blob. The person never meets the line between the two, and a dropped line is tried again by itself.
import { DIRECT_BYTES, UPLOAD_BYTES } from "../../../lib/file-limits.ts";
import { toBase64 } from "./base64.ts";

export type FileBody = { base64: string } | { blobId: string };
export interface Uploading {
  /** Ask for a one-time upload address (files.upload_url). */
  slot(input: { size: number; mime: string }): Promise<unknown>;
  /** Send the bytes there; left out where this device cannot. */
  put: ((url: string, bytes: Uint8Array) => Promise<void>) | undefined;
  /** How a pause between tries passes, from the caller's clock. Without one the next try starts at once. */
  wait?: (ms: number) => Promise<void>;
}

/** The pauses before the second, third and fourth try. */
const PAUSES = [1000, 3000, 8000];

/** Signed out, not allowed or refused as it is: asking again gets the same answer. */
const final = (e: unknown): boolean =>
  /^(auth|authz|validation|policy|permission)\./.test(String((e as { code?: unknown } | null)?.code ?? "")) ||
  /over the size limit|signed out/i.test(String((e as { message?: unknown } | null)?.message ?? ""));

/** "26 MB", rounded up so a file just over the limit never reads as under it. */
const megabytes = (n: number): string => `${Math.ceil((n / 1024 / 1024) * 10) / 10} MB`;

export async function fileBody(up: Uploading, name: string, bytes: Uint8Array, mime: string): Promise<FileBody> {
  if (bytes.length <= DIRECT_BYTES) return { base64: toBase64(bytes) };
  if (bytes.length > UPLOAD_BYTES) throw new Error(`${name} is ${megabytes(bytes.length)}. Files up to ${megabytes(UPLOAD_BYTES)} can be sent.`);
  if (!up.put) throw new Error(`${name} cannot be sent from this device.`);
  for (let n = 0; ; n++) {
    try {
      // a new address each time: one that was half used cannot be told from one that was never used
      const at = (await up.slot({ size: bytes.length, mime })) as { url: string; blobId: string };
      await up.put(at.url, bytes);
      return { blobId: at.blobId };
    } catch (e) {
      const ms = PAUSES[n];
      if (ms === undefined || final(e)) throw e;
      await up.wait?.(ms);
    }
  }
}
