// esign: the secrets of built-in signing and the marks kept of them. A link and a pass are 256 random bits, and only their SHA-256 is stored.
// @reads ../migrations/0005_esign_turn.sql

import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { many, one } from "./send.ts";

type Row = Record<string, unknown>;

export async function sha256Hex(bytes: Uint8Array | string): Promise<string> {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newToken(): string {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** What the sender agreed to, as one hash: who signs, in which order, the title, the words, the document itself, the mailbox, the sender and the last day. Reads everything before it waits. */
export async function agreedHash(ctx: Ctx, envelopeId: string): Promise<string> {
  const e = one(ctx, "SELECT * FROM esign_envelope WHERE id = ?", envelopeId) as Row;
  const signers = many(
    ctx,
    "SELECT idx, name, email, order_no FROM esign_vsigner WHERE envelope_id = ? ORDER BY idx",
    envelopeId,
  );
  const sent = one(ctx, "SELECT sent FROM esign_doc WHERE envelope_id = ?", envelopeId)?.sent;
  const doc = await sha256Hex(sent instanceof Uint8Array ? sent : new Uint8Array(0));
  const who = signers.map((s) => [s.idx, s.name, s.email, s.order_no]);
  return sha256Hex(
    JSON.stringify([who, e.title, e.message, e.file_id, e.created_by, e.sender_name, e.expires_at, e.mailbox_id, doc]),
  );
}

/** Keeps the mailbox the mails leave from and what the sender agreed to, before the first mail goes out. */
export async function keepAgreed(ctx: Ctx, envelopeId: string, mailboxId: string): Promise<void> {
  ctx.db.run("UPDATE esign_envelope SET mailbox_id = ? WHERE id = ?", mailboxId, envelopeId);
  const agreed = await agreedHash(ctx, envelopeId);
  ctx.db.run("UPDATE esign_envelope SET agreed_sha256 = ? WHERE id = ?", agreed, envelopeId);
}

export interface Turn {
  envelopeId: string;
  /** the sender, whom the host calls for */
  person: string;
  pass: string;
}
/** After a signature: when it was the last of its step, the next step's turn has come and the host gets the pass for its mail. Never waits, so of two people who sign together exactly one passes the turn on. */
export function openTurn(ctx: Ctx, envelopeId: string, signedOrder: number, pass: string, hash: string): Turn | null {
  const next = one(
    ctx,
    "SELECT MIN(order_no) AS n FROM esign_vsigner WHERE envelope_id = ? AND status != ?",
    envelopeId,
    "signed",
  )?.n;
  if (typeof next !== "number" || next <= signedOrder) return null;
  ctx.db.run("UPDATE esign_envelope SET turn_hash = ?, turn_at = ? WHERE id = ?", hash, ctx.now(), envelopeId);
  const person = one(ctx, "SELECT created_by FROM esign_envelope WHERE id = ?", envelopeId)?.created_by;
  return { envelopeId, person: String(person), pass };
}
