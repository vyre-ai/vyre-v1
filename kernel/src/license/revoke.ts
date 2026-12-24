// A revocation: Vyre's signed word that one license is cancelled. The service sends it in place of a renewal. It is signed,
// so nobody between the Space and Vyre can stop a customer's Space by inventing one, and it names the Space's key, so it
// stops only that Space. A new license has a new id, so paying again is never held back by an old revocation.
import { canonical } from "../seal/wire.ts";
import { ed25519Sign, ed25519Verify } from "../seal/box.ts";
import { MAX_LICENSE_FILE_BYTES } from "./file.ts";

export interface RevocationBody {
  /** The license id that ended. */
  id: string;
  /** The Space's public key it was for. */
  spaceKey: string;
  at: number;
}

export interface Revocation {
  v: 1;
  body: RevocationBody;
  sig: string;
}

const bytesOf = (b: RevocationBody): Uint8Array => new TextEncoder().encode(`vyre.license.revoke.v1\n${canonical(b)}`);

export const signRevocation = (body: RevocationBody, vyreSeed: string): string =>
  JSON.stringify({ v: 1, body, sig: ed25519Sign(vyreSeed, bytesOf(body)) } satisfies Revocation);

/** The revocation's body when it is genuine and for this Space's key, else null. */
export function verifyRevocation(raw: string, ctx: { vyrePublicKey: string; spaceKey: string }): RevocationBody | null {
  if (typeof raw !== "string" || raw.length > MAX_LICENSE_FILE_BYTES || ctx.vyrePublicKey === "") return null;
  let j: Partial<Revocation> | null;
  try {
    j = JSON.parse(raw) as Partial<Revocation> | null;
  } catch {
    return null;
  }
  const b = j?.body;
  if (j?.v !== 1 || typeof j.sig !== "string" || !b) return null;
  if (typeof b.id !== "string" || typeof b.spaceKey !== "string" || typeof b.at !== "number") return null;
  const body: RevocationBody = { id: b.id, spaceKey: b.spaceKey, at: b.at };
  if (!ed25519Verify(ctx.vyrePublicKey, bytesOf(body), j.sig)) return null;
  return body.spaceKey === ctx.spaceKey ? body : null;
}
