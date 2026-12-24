// The license file (LICENSING.md, "How a license works"): one Space, one customer, a seat count, features, a 30 day life,
// and the Space's own public key, all signed by Vyre with Ed25519. The signing seed lives only in our license service;
// the kernel holds the public half and can only check. `signLicense` is here so the service and the tests share one byte format.
import { canonical } from "../seal/wire.ts";
import { ed25519Sign } from "../seal/box.ts";

export const LICENSE_DAYS = 30;
export const GRACE_DAYS = 14;
export const DAY_MS = 86_400_000;
export const MAX_LICENSE_FILE_BYTES = 16 * 1024;

export interface LicenseBody {
  /** The license's own id, so a revoked one can be named. */
  id: string;
  /** The Space this license is for. */
  space: string;
  customer: string;
  /** How many people. */
  seats: number;
  features: readonly string[];
  issuedAt: number;
  expiresAt: number;
  /** The Space's own public key (Ed25519, base64url). A license made for one Space's key opens on no other. */
  spaceKey: string;
  /** The random number the Space sent with its request, signed into the file the service answers with. Only a file that carries the number just sent can reset the Space's clock, so an old file replayed from the network is refused. Absent in a file made by hand. */
  nonce?: string;
}

export interface LicenseFile {
  v: 1;
  body: LicenseBody;
  /** Ed25519 signature by Vyre over `signedBytes(body)`, base64url. */
  sig: string;
}

/** The bytes Vyre signs. The domain line keeps a license signature from standing for any other signed thing. */
export const signedBytes = (body: LicenseBody): Uint8Array =>
  new TextEncoder().encode(`vyre.license.v1\n${canonical(body)}`);

/** What the Space signs when it asks Vyre for a license, and what the service checks. One byte form for both sides. */
export const requestBytes = (r: { code: string; spaceKey: string; seats: number; version: string; nonce: string }): Uint8Array =>
  new TextEncoder().encode(
    `vyre.license.request.v2\n${canonical({ code: r.code, spaceKey: r.spaceKey, seats: r.seats, version: r.version, nonce: r.nonce })}`,
  );
export const NONCE_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;

export function signLicense(body: LicenseBody, vyreSeed: string): LicenseFile {
  return { v: 1, body, sig: ed25519Sign(vyreSeed, signedBytes(body)) };
}

export const encodeLicense = (file: LicenseFile): string => JSON.stringify(file);

const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const KEY = /^[A-Za-z0-9_-]{43}$/;

/** The file as text to a typed file, or null. Shapes only: whether it is genuine is `verifyLicense`'s job. */
export function parseLicense(raw: string): LicenseFile | null {
  if (typeof raw !== "string" || raw.length > MAX_LICENSE_FILE_BYTES) return null;
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return null;
  }
  if (j === null || typeof j !== "object" || Array.isArray(j)) return null;
  const f = j as { v?: unknown; body?: unknown; sig?: unknown };
  const b = f.body as Partial<Record<keyof LicenseBody, unknown>> | null;
  if (f.v !== 1 || typeof f.sig !== "string" || b === null || typeof b !== "object" || Array.isArray(b)) return null;
  if (!isText(b.id) || !isText(b.space) || !isText(b.customer) || !isCount(b.seats)) return null;
  if (!isTime(b.issuedAt) || !isTime(b.expiresAt) || b.expiresAt <= b.issuedAt) return null;
  if (typeof b.spaceKey !== "string" || !KEY.test(b.spaceKey)) return null;
  if (!Array.isArray(b.features) || b.features.length > 64 || !b.features.every((x) => isText(x, 64))) return null;
  return {
    v: 1,
    sig: f.sig,
    body: {
      id: b.id,
      space: b.space,
      customer: b.customer,
      seats: b.seats,
      features: [...(b.features as string[])],
      issuedAt: b.issuedAt,
      expiresAt: b.expiresAt,
      spaceKey: b.spaceKey,
      ...(typeof b.nonce === "string" && NONCE_SHAPE.test(b.nonce) ? { nonce: b.nonce } : {}),
    },
  };
}
