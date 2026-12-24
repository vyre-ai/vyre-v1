// What the license service does, with no network in it: issue a code, activate and renew a Space, revoke, and make a signed
// file for a hand renewal. The signing seed comes in as a value and is used only to sign; it is never written anywhere.
import { randomBytes } from "node:crypto";
import { ed25519Verify, sha256b64 } from "../../../kernel/src/seal/index.ts";
import { DAY_MS, LICENSE_DAYS, NONCE_SHAPE, requestBytes, signLicense } from "../../../kernel/src/license/file.ts";
import { signRevocation } from "../../../kernel/src/license/revoke.ts";
import type { Store } from "./store.ts";
import { addressKey, createLimiter } from "./ratelimit.ts";

export type Refusal = "unknown_code" | "code_in_use" | "bad_request" | "rate_limited" | "revoked";
export type Answer = { status: number; body: { license: string } | { revoked: string } | { error: Refusal } };

const STATUS: Record<Refusal, number> = { unknown_code: 404, code_in_use: 409, bad_request: 400, rate_limited: 429, revoked: 403 };
const refuse = (r: Refusal): Answer => ({ status: STATUS[r], body: { error: r } });

const CODE_SHAPE = /^[A-Za-z0-9-]{16,64}$/;
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const VERSION_SHAPE = /^[0-9A-Za-z.+_-]{1,32}$/;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** The longest period a hand file may run: three years and a few days. It cannot be cancelled on a server that never asks. */
export const MAX_FILE_DAYS = 1100;

export interface ServiceDeps {
  store: Store;
  clock: { now(): number };
  /** Ed25519 seed, base64url, from the environment. */
  signingSeed: string;
  /** Tries per address and per code in a window. Defaults: 20 and 5 in a minute. */
  limits?: { perAddress: number; perCode: number; windowMs: number };
}

export interface Service {
  issue(o: { customer: string; seats: number; features?: string[] }): { id: string; code: string };
  /** A Space asks. `address` is for the limit only and is never stored. */
  ask(path: "activate" | "renew", body: unknown, address: string): Answer;
  revoke(id: string): boolean;
  /** Free the code to bind to a new Space (a moved or rebuilt Space). */
  rebind(id: string): boolean;
  /** A signed file for a Space key, for a hand renewal by support. Null when the license is unknown or cancelled, or the period is out of range. */
  fileFor(id: string, spaceKey: string, days?: number): string | null;
  list(): Array<{ id: string; customer: string; seats: number; bound: boolean; revoked: boolean }>;
  /** A consistent copy of the whole database, as SQLite file bytes. */
  backup(): Buffer;
}

export const hashCode = (code: string): string => sha256b64(`vyre.license.code.v1\n${code.toUpperCase()}`);
/** The Space's name as the license shows it: derived from its public key, since the service is never told anything else. */
export const spaceNameOf = (spaceKey: string): string => `key_${sha256b64(spaceKey).slice(0, 16)}`;

function newCode(): string {
  const b = randomBytes(20);
  const chars = Array.from(b, (x) => ALPHABET[x & 31] ?? "A").join("");
  return (chars.match(/.{4}/g) ?? []).join("-");
}

export function createService(d: ServiceDeps): Service {
  const { store, clock } = d;
  const lim = d.limits ?? { perAddress: 20, perCode: 5, windowMs: 60_000 };
  const byAddress = createLimiter({ now: clock.now, max: lim.perAddress, windowMs: lim.windowMs });
  const byCode = createLimiter({ now: clock.now, max: lim.perCode, windowMs: lim.windowMs });

  const sign = (id: string, spaceKey: string, nonce?: string, days = LICENSE_DAYS): string => {
    const row = store.byId(id);
    if (row === null) throw new Error("license vanished between two reads");
    const at = clock.now();
    return JSON.stringify(
      signLicense(
        {
          id: row.id,
          space: spaceNameOf(spaceKey),
          customer: row.customer,
          seats: row.seats,
          features: row.features,
          issuedAt: at,
          expiresAt: at + days * DAY_MS,
          spaceKey,
          ...(nonce !== undefined ? { nonce } : {}),
        },
        d.signingSeed,
      ),
    );
  };

  return {
    issue(o) {
      const code = newCode();
      const id = `lic_${randomBytes(6).toString("hex")}`;
      store.insert({ id, codeHash: hashCode(code), customer: o.customer, seats: o.seats, features: o.features ?? [], createdAt: clock.now() });
      return { id, code };
    },

    ask(path, raw, address) {
      if (!byAddress.allow(`a:${addressKey(address)}`)) return refuse("rate_limited");
      const b = raw as { code?: unknown; spaceKey?: unknown; seats?: unknown; version?: unknown; nonce?: unknown; sig?: unknown } | null;
      if (
        b === null || typeof b !== "object" ||
        typeof b.code !== "string" || !CODE_SHAPE.test(b.code) ||
        typeof b.spaceKey !== "string" || !KEY_SHAPE.test(b.spaceKey) ||
        typeof b.seats !== "number" || !Number.isSafeInteger(b.seats) || b.seats < 0 || b.seats > 1_000_000 ||
        typeof b.version !== "string" || !VERSION_SHAPE.test(b.version) ||
        typeof b.nonce !== "string" || !NONCE_SHAPE.test(b.nonce) ||
        typeof b.sig !== "string"
      )
        return refuse("bad_request");
      const req = { code: b.code, spaceKey: b.spaceKey, seats: b.seats, version: b.version, nonce: b.nonce };
      const hash = hashCode(req.code);
      if (!byCode.allow(`c:${hash}`)) return refuse("rate_limited");
      // Proof of the key comes before anything is said about the code, so a caller without a key learns nothing about which codes exist.
      if (!ed25519Verify(req.spaceKey, requestBytes(req), b.sig)) return refuse("bad_request");
      const row = store.byCodeHash(hash);
      if (row === null) return refuse("unknown_code");
      if (row.spaceKey !== null && row.spaceKey !== req.spaceKey) return refuse("code_in_use");
      if (row.revokedAt !== null) {
        if (path === "activate" || row.spaceKey === null) return refuse("revoked");
        return { status: 200, body: { revoked: signRevocation({ id: row.id, spaceKey: req.spaceKey, at: row.revokedAt }, d.signingSeed) } };
      }
      if (row.spaceKey === null) {
        if (path === "renew") return refuse("bad_request");
        store.bind(row.id, req.spaceKey);
      }
      store.noteUse({ licenseId: row.id, at: clock.now(), seats: req.seats, version: req.version });
      return { status: 200, body: { license: sign(row.id, req.spaceKey, req.nonce) } };
    },

    revoke(id) {
      const row = store.byId(id);
      if (row === null) return false;
      store.revoke(id, clock.now());
      return true;
    },

    rebind(id) {
      if (store.byId(id) === null) return false;
      store.bind(id, null);
      return true;
    },

    fileFor(id, spaceKey, days = LICENSE_DAYS) {
      if (!Number.isSafeInteger(days) || days < 1 || days > MAX_FILE_DAYS) return null;
      const row = store.byId(id);
      if (row === null || row.revokedAt !== null || !KEY_SHAPE.test(spaceKey)) return null;
      if (row.spaceKey !== null && row.spaceKey !== spaceKey) return null;
      if (row.spaceKey === null) store.bind(id, spaceKey);
      return sign(id, spaceKey, undefined, days);
    },

    list: () => store.list().map((r) => ({ id: r.id, customer: r.customer, seats: r.seats, bound: r.spaceKey !== null, revoked: r.revokedAt !== null })),
    backup: () => store.snapshot(),
  };
}
