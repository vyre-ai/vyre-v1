// The signing key as the service meets it: a seed from the environment. Only the public half is ever printed.
import { createPrivateKey, createPublicKey } from "node:crypto";

const ED_PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
const SEED_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export class SigningKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SigningKeyError";
  }
}

/** The public key (base64url) for a seed. Throws a plain error that never includes the seed. */
export function publicOfSeed(seed: string | undefined): string {
  if (seed === undefined || !SEED_SHAPE.test(seed))
    throw new SigningKeyError("LICENSE_SIGNING_SEED is missing or is not a 32 byte key in base64url. Make one with keygen.ts.");
  const priv = createPrivateKey({ key: Buffer.concat([ED_PKCS8, Buffer.from(seed, "base64url")]), format: "der", type: "pkcs8" });
  return String(createPublicKey(priv).export({ format: "jwk" }).x);
}
