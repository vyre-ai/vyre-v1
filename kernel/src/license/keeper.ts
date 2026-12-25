// The Space's license keeper: holds the Space key and the installed license, and answers the door. The one place that
// decides whether work may start. Time comes from the kernel clock, and never runs backward: a Space whose computer clock
// is set back keeps the latest time it has seen, so expiry cannot be dodged by changing the date.
import type { Clock } from "../clock/index.ts";
import type { LicenseBody } from "./file.ts";
import { BUILD } from "./build.ts";
import { devModeFor } from "./dev.ts";
import type { BuildInfo } from "./dev.ts";
import { openSpaceKey } from "./keys.ts";
import { openOrigin } from "./origin.ts";
import type { KeyValue } from "./keys.ts";
import { DAY_MS, GRACE_DAYS } from "./file.ts";
import { CONNECTS_SERVER, SERVER_NEEDS_LICENSE, graceDaysLeft, mayStart, noticeFor, stateAt } from "./rule.ts";
import type { CallFacts, LicenseState } from "./rule.ts";
import { verifyRevocation } from "./revoke.ts";
import { VERIFY_LINES, verifyLicense } from "./verify.ts";
import type { VerifyFailure } from "./verify.ts";

const FILE = "license.file";
const SEEN = "license.seen";
const NOTICED = "license.noticed";
const REVOKED = "license.revoked";
const SAVE_SEEN_EVERY_MS = 60_000;

export type InstallFailure = VerifyFailure | "older" | "ended" | "revoked" | "stale";

export const INSTALL_LINES: Readonly<Record<InstallFailure, string>> = {
  ...VERIFY_LINES,
  older: "This Space already has a newer license than that file. Nothing was changed.",
  ended: "That license has already ended. Ask Vyre for a current one.",
  revoked: "That license was cancelled. Ask Vyre for a current one.",
  stale: "That answer from Vyre was not for this request, so it was not used. It will try again.",
};

export interface LicenseNotice {
  state: LicenseState;
  text: string;
}

export interface LicenseStatus {
  state: LicenseState;
  customer: string | null;
  seats: number | null;
  features: readonly string[];
  expiresAt: number | null;
  /** Days of grace left, or null outside grace. */
  graceDaysLeft: number | null;
  /** The plain sentence a person reads, or null while active. */
  notice: string | null;
  /** The Space's public key: the one thing besides a code, a seat count and a version that activation sends. */
  spaceKey: string;
}

export type GateResult = { ok: true } | { ok: false; state: "none" | "lapsed"; text: string };

export interface LicenseKeeperDeps {
  kv: KeyValue;
  /** The Space's root key; the license key is derived from it. */
  rootKey: Uint8Array | string;
  clock: Pick<Clock, "now" | "monotonic">;
  /** Vyre's public key. Default: the one the build was stamped with, empty in a development build. */
  vyrePublicKey?: string;
  /** The build. Default: this one. A test passes its own. */
  build?: BuildInfo;
  /** The development flag. Throws at creation in a release build. */
  devFlag?: boolean;
  spaceId?: string;
  /** One person on their own computer, asked each time (host/src/license-free.ts). Absent: never. */
  free?(): boolean;
  /** Called once when the state changes to grace, lapsed or none. Must not throw. */
  notify?(n: LicenseNotice): void;
}

export interface LicenseKeeper {
  status(): LicenseStatus;
  /** The door's question. Reads and exports are always ok; starting work needs an active or grace license. */
  gate(call: CallFacts): GateResult;
  /** Verify and keep a license file (from activation, a renewal or an upload). Nothing is stored unless it is genuine. */
  /** `sentNonce` is given only for a file that came back from Vyre's service over the network: it must carry the number this Space just sent, and be strictly newer than the license held. Its signed time then resets a clock that ran ahead. An old file replayed from the network carries an old number and is refused. */
  install(raw: string, opts?: { sentNonce?: string }): { ok: true; body: LicenseBody } | { ok: false; reason: InstallFailure; text: string };
  /** Once, at the first start of this release: whether this Space came from 1.x with people in it. Later calls change nothing. */
  cameFrom(oldRelease: boolean): void;
  /** The end of the upgraded Space's 30 days while the owner should be reminded (the last 7, once), else null. */
  upgradeReminder(): number | null;
  upgradeReminded(): void;
  /** Keep Vyre's signed cancellation of a license. False when it is not genuine, not for this Space, or not new. */
  revoke(raw: string): boolean;
  /** The Space key signs a request, so a license code alone cannot renew for another Space. */
  sign(message: Uint8Array): string;
  /** The installed license, or null. */
  current(): LicenseBody | null;
  /** The time the kernel trusts: the clock, never earlier than the latest it has seen. */
  now(): number;
}

function readIds(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const j: unknown = JSON.parse(raw);
    return Array.isArray(j) ? j.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function createLicenseKeeper(d: LicenseKeeperDeps): LicenseKeeper {
  const build = d.build ?? BUILD;
  const dev = devModeFor(d.devFlag === true, build);
  const key = openSpaceKey(d.kv, d.rootKey);
  const vctx = { vyrePublicKey: d.vyrePublicKey ?? build.vyreKey, spaceKey: key.publicKey(), ...(d.spaceId ? { spaceId: d.spaceId } : {}) };
  let body: LicenseBody | null = null;
  const stored = d.kv.get(FILE);
  if (stored !== null) {
    const v = verifyLicense(stored, vctx);
    if (v.ok) body = v.body;
  }
  let seen = Number(d.kv.get(SEEN)) || 0;
  let saved = seen;
  // How far the computer's clock ran ahead of Vyre's signed time at the last online renewal, when it was more than 48 hours. Kept in memory
  // only: after a restart the Space asks Vyre again before it trusts its own clock.
  let offset = 0;
  const revoked = new Set<string>(readIds(d.kv.get(REVOKED)));
  const isRevoked = (): boolean => body !== null && revoked.has(body.id);

  // Time counts on from what was last known by how long the process has run, so a clock set back never makes it stand still.
  const running = (): number => Math.floor(d.clock.monotonic?.() ?? 0);
  let counted = running();
  const now = (): number => {
    const r = running();
    seen += Math.max(0, r - counted);
    counted = r;
    // The latest time seen never runs backward, but it cannot run past 48 hours after the end of the grace of the license held:
    // one forward jump of the computer's clock (a bad time server, a VM waking with the wrong date) must not pin it for good.
    const cap = body === null ? Infinity : body.expiresAt + GRACE_DAYS * DAY_MS + 2 * DAY_MS;
    const t = Math.min(Math.max(d.clock.now() + offset, seen), cap);
    seen = t;
    if (t - saved >= SAVE_SEEN_EVERY_MS) {
      d.kv.set(SEEN, String(t));
      saved = t;
    }
    return t;
  };

  const origin = openOrigin(d.kv, d.rootKey);
  // The end of the 30 days, for a Space with no license of its own. An installed license takes over entirely.
  const upgradeEnd = (): number | null => (body === null ? origin.endsAt() : null);

  const settle = (): { state: LicenseState; at: number; notice: string | null; alone: boolean } => {
    const at = now();
    const end = upgradeEnd();
    const licensed = stateAt(body, at, isRevoked());
    const alone = !dev && licensed !== "active" && d.free?.() === true;
    // a license that works, its extra days and the 30 days after an upgrade say how many people there may be, so they come before free; after that nothing is taken from a person on their own computer
    const state: LicenseState = dev ? "dev" : licensed === "active" || licensed === "grace" ? licensed : end !== null && at < end ? "grace" : alone ? "free" : licensed;
    const notice = noticeFor(state, body, at, isRevoked(), end, alone);
    const mark = `${state}:${body?.id ?? ""}${state === "grace" && notice === null ? ":quiet" : ""}`;
    if (d.kv.get(NOTICED) !== mark) {
      d.kv.set(NOTICED, mark);
      if (notice !== null && state !== "dev" && d.notify) d.notify({ state, text: notice });
    }
    return { state, at, notice, alone };
  };

  return Object.freeze({
    now,
    current: () => body,
    sign: (m: Uint8Array) => key.sign(m),
    status(): LicenseStatus {
      const { state, at, notice } = settle();
      return {
        state,
        customer: body?.customer ?? null,
        seats: body?.seats ?? null,
        features: body?.features ?? [],
        expiresAt: body?.expiresAt ?? null,
        graceDaysLeft: state !== "grace" || notice === null ? null : body !== null ? graceDaysLeft(body, at) : Math.ceil(((upgradeEnd() ?? at) - at) / DAY_MS),
        notice,
        spaceKey: key.publicKey(),
      };
    },
    cameFrom(oldRelease: boolean): void {
      origin.record(oldRelease ? now() : null);
    },
    upgradeReminder(): number | null {
      return body === null && !dev && origin.reminderDue(now()) && !settle().alone ? origin.endsAt() : null;
    },
    upgradeReminded: () => origin.reminded(),
    revoke(raw: string): boolean {
      const r = verifyRevocation(raw, vctx);
      if (r === null || revoked.has(r.id)) return false;
      revoked.add(r.id);
      d.kv.set(REVOKED, JSON.stringify([...revoked]));
      settle();
      return true;
    },
    gate(call: CallFacts): GateResult {
      const { state, notice } = settle();
      if (mayStart(state, call)) return { ok: true };
      return { ok: false, state: state === "none" || state === "free" ? "none" : "lapsed", text: CONNECTS_SERVER.includes(call.cap) ? SERVER_NEEDS_LICENSE : (notice ?? "") };
    },
    install(raw: string, opts?: { sentNonce?: string }) {
      const fromVyre = opts?.sentNonce !== undefined;
      const refuse = (reason: InstallFailure) => ({ ok: false as const, reason, text: INSTALL_LINES[reason] });
      const v = verifyLicense(raw, vctx);
      if (!v.ok) return refuse(v.reason);
      if (fromVyre && v.body.nonce !== opts?.sentNonce) return refuse("stale");
      if (fromVyre && body !== null && v.body.issuedAt <= body.issuedAt) return refuse("older");
      if (revoked.has(v.body.id)) return refuse("revoked");
      if (stateAt(v.body, fromVyre ? v.body.issuedAt : now()) === "lapsed") return refuse("ended");
      if (body !== null && v.body.issuedAt < body.issuedAt) return refuse("older");
      d.kv.set(FILE, raw);
      body = v.body;
      // A file from Vyre carries Vyre's own time (issuedAt, signed): the one thing that can pull a clock that ran ahead back.
      if (fromVyre) {
        seen = v.body.issuedAt;
        counted = running();
        const diff = v.body.issuedAt - d.clock.now();
        offset = diff < -2 * DAY_MS ? diff : 0;
        saved = seen;
        d.kv.set(SEEN, String(seen));
      }
      settle();
      return { ok: true as const, body: v.body };
    },
  });
}
