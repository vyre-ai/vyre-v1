// The Space's own key pair. The kernel makes it on first need and keeps the private half sealed under a key derived from
// the Space's root key, in the kernel's store. Its public half goes to us at activation and into every license made for
// this Space, so a license file copied to another Space does not open there.
import { aesUnwrap, aesWrap, ed25519Pair, ed25519Sign, hkdf32 } from "../seal/box.ts";
import type { Box } from "../seal/box.ts";

/** The part of the kernel's store the license needs: one text value by name. */
export interface KeyValue {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface SpaceKey {
  /** Ed25519 public key, base64url. */
  publicKey(): string;
  /** Sign with the private half, which never leaves this object. */
  sign(message: Uint8Array): string;
}

const SLOT = "license.space-key";
const AAD = "vyre.license.space-key.v1";

export class SpaceKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpaceKeyError";
  }
}

export function openSpaceKey(kv: KeyValue, rootKey: Uint8Array | string): SpaceKey {
  if (!rootKey || rootKey.length < 16) throw new SpaceKeyError("The Space's root key is missing, so its license key cannot be kept.");
  const kek = hkdf32(rootKey, "vyre/license/v1", "space-key");
  const stored = kv.get(SLOT);
  let pair: { pub: string; seed: string };
  if (stored === null) {
    pair = ed25519Pair();
    const box = aesWrap(kek, new TextEncoder().encode(JSON.stringify(pair)), AAD);
    kv.set(SLOT, JSON.stringify(box));
  } else {
    // A stored key that no longer opens is never replaced: a new key would orphan the license, and silent loss of the
    // old one is worse than a plain stop. The person is told to restore it from a backup.
    try {
      pair = JSON.parse(aesUnwrap(kek, JSON.parse(stored) as Box, AAD).toString("utf8")) as typeof pair;
    } catch {
      throw new SpaceKeyError("This Space's license key could not be opened. Restore the Space from a backup, or ask Vyre support.");
    }
  }
  const { pub, seed } = pair;
  return Object.freeze({ publicKey: () => pub, sign: (m: Uint8Array) => ed25519Sign(seed, m) });
}
