// Is this license genuine, and is it for this Space? Time is not judged here (see state.ts): a file past its end is still genuine.
import { ed25519Verify } from "../seal/box.ts";
import { parseLicense, signedBytes } from "./file.ts";
import type { LicenseBody } from "./file.ts";

export type VerifyFailure = "unreadable" | "bad_signature" | "wrong_space_key" | "wrong_space";

export type Verified = { ok: true; body: LicenseBody } | { ok: false; reason: VerifyFailure };

export interface VerifyContext {
  /** Vyre's public key, built into the kernel. Empty means no license can be genuine. */
  vyrePublicKey: string;
  /** This Space's own public key: a license made for another Space's key fails. */
  spaceKey: string;
  /** This Space's id, when known. A license that names another Space fails. */
  spaceId?: string;
}

export function verifyLicense(raw: string, ctx: VerifyContext): Verified {
  const file = parseLicense(raw);
  if (file === null) return { ok: false, reason: "unreadable" };
  if (ctx.vyrePublicKey === "" || !ed25519Verify(ctx.vyrePublicKey, signedBytes(file.body), file.sig))
    return { ok: false, reason: "bad_signature" };
  if (file.body.spaceKey !== ctx.spaceKey) return { ok: false, reason: "wrong_space_key" };
  if (ctx.spaceId !== undefined && file.body.space !== ctx.spaceId) return { ok: false, reason: "wrong_space" };
  return { ok: true, body: file.body };
}

/** What a person is told when a file is refused. Plain words, no key, no file text. */
export const VERIFY_LINES: Readonly<Record<VerifyFailure, string>> = {
  unreadable: "That is not a Vyre license file. Download it again from your license email and upload it whole.",
  bad_signature: "That license file was not signed by Vyre, or it was changed. Download it again.",
  wrong_space_key: "That license was made for a different Space. Ask Vyre for one made for this Space.",
  wrong_space: "That license names a different Space. Ask Vyre for one made for this Space.",
};
