// A file over UPLOAD_BYTES is stored in pieces of PART_BYTES, each sealed on its own, so nothing ever holds the whole of it.
// Each piece is sealed with a first line that says which file it belongs to, which place it has and how big the whole is; a piece that was moved, swapped or cut off does not open.
// The files_blob row (key_id PARTS_KEY) is made only when every piece is in: until then there is no file to see.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { boundedScope } from "../../../kernel/src/seal/scope.ts";
import { PART_BYTES, UPLOAD_BYTES } from "../../../lib/file-limits.ts";
import { fail, many, num, one } from "./tree.ts";

type Row = Record<string, unknown>;

export const PARTS_KEY = "parts";

export const isParted = (blob: Row): boolean => String(blob.key_id) === PARTS_KEY;

const partCount = (total: number): number => Math.ceil(total / PART_BYTES);
const partLength = (total: number, n: number): number => Math.min(PART_BYTES, total - n * PART_BYTES);
const header = (blobId: string, n: number, total: number): Uint8Array =>
  new TextEncoder().encode(`${blobId}/${n}/${partCount(total)}/${total}\n`);
const partScope = (ctx: Ctx, blobId: string, n: number): string => boundedScope("files.part", ctx.space, `${blobId}/${n}`);

/** An opener that needs the whole file at once says no, in words a person can act on. */
export function refuseParted(ctx: Ctx, blob: Row): void {
  if (isParted(blob))
    fail(ctx, "validation.too_large", `This file is over ${UPLOAD_BYTES / 1024 / 1024} MB, so Vyre cannot open it here. Download it instead.`);
}

/** Stores one piece; the last one to arrive makes the blob. The caller has already checked the address, the person and the time. `hash` is that of `plain`. */
export function putPart(ctx: Ctx, up: Row, n: number, plain: Uint8Array, hash: string): void {
  const blobId = String(up.id);
  const total = num(up.size);
  if (!Number.isInteger(n) || n < 0 || n >= partCount(total) || plain.byteLength !== partLength(total, n))
    fail(ctx, "validation.bad_input", "That piece does not fit this upload.");
  const held = one(ctx, "SELECT * FROM files_blob_part WHERE blob_id = ? AND n = ?", blobId, n);
  if (held) {
    // a piece sent again, because the answer to the first send was lost
    if (String(held.hash) !== hash) fail(ctx, "validation.bad_input", "That piece was already sent with other contents.");
    return;
  }
  const head = header(blobId, n, total);
  const bound = new Uint8Array(head.byteLength + plain.byteLength);
  bound.set(head);
  bound.set(plain, head.byteLength);
  const sealed = ctx.seal.seal(bound, partScope(ctx, blobId, n));
  ctx.db.run(
    "INSERT INTO files_blob_part (blob_id, n, hash, key_id, nonce, bytes) VALUES (?, ?, ?, ?, ?, ?)",
    blobId,
    n,
    hash,
    sealed.keyId,
    sealed.nonce,
    sealed.bytes,
  );
  if (many(ctx, "SELECT n FROM files_blob_part WHERE blob_id = ?", blobId).length < partCount(total)) return;
  ctx.db.run(
    "INSERT INTO files_blob (id, hash, size, mime, key_id, nonce, bytes, scope, created_at, refs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    blobId,
    `parts:${blobId}`,
    total,
    up.mime ?? "application/octet-stream",
    PARTS_KEY,
    "",
    "",
    boundedScope("files.blob", ctx.space, blobId),
    ctx.now(),
    0,
  );
}

function openPart(ctx: Ctx, blobId: string, n: number, total: number): Uint8Array {
  const broken = (): never => fail(ctx, "internal.unexpected", "The blob failed its integrity check.", { blobId });
  const row = one(ctx, "SELECT * FROM files_blob_part WHERE blob_id = ? AND n = ?", blobId, n);
  if (!row) return broken();
  const head = header(blobId, n, total);
  let bound: Uint8Array;
  try {
    bound = ctx.seal.unseal({ keyId: String(row.key_id), nonce: String(row.nonce), bytes: String(row.bytes) });
  } catch {
    // a piece that does not open is said the same way as a missing or moved one
    return broken();
  }
  if (bound.byteLength !== head.byteLength + partLength(total, n) || !head.every((b, i) => bound[i] === b)) return broken();
  return bound.subarray(head.byteLength);
}

/** The bytes from `offset`, at most `length` of them, opening only the pieces they lie in. */
export function readParts(ctx: Ctx, blobId: string, total: number, offset: number, length: number): Uint8Array {
  const start = Math.min(offset, total);
  const end = Math.min(total, start + length);
  const out = new Uint8Array(end - start);
  for (let at = start; at < end; ) {
    const n = Math.floor(at / PART_BYTES);
    const from = at - n * PART_BYTES;
    const piece = openPart(ctx, blobId, n, total).subarray(from, from + (end - at));
    out.set(piece, at - start);
    at += piece.byteLength;
  }
  return out;
}

/** Deletes a blob and every piece of it, finished or not. Every place that deletes a blob comes through here. */
export function dropBlob(ctx: Ctx, blobId: string): void {
  ctx.db.run("DELETE FROM files_blob_part WHERE blob_id = ?", blobId);
  ctx.db.run("DELETE FROM files_blob WHERE id = ?", blobId);
}
