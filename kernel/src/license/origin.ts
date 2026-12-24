// Where a Space came from, written down once (LICENSING.md, "Upgraded from 1.x"). A Space upgraded from Vyre 1 works for 30
// days without a code. The record is sealed under the Space root key, so editing the file cannot move the date, and it is
// written only on the first start of this release: a Space that already has one, new or upgraded, never gets another.
import { aesUnwrap, aesWrap, hkdf32 } from "../seal/box.ts";
import type { Box } from "../seal/box.ts";
import { DAY_MS } from "./file.ts";
import type { KeyValue } from "./keys.ts";

export const UPGRADE_DAYS = 30;
/** How long before the end the owner and admins are told once more. */
export const UPGRADE_REMIND_DAYS = 7;

const SLOT = "license.origin";
const REMINDED = "license.origin.reminded";
const AAD = "vyre.license.origin.v1";

export interface SpaceOrigin {
  /** Writes the record if there is none. `upgradedAt` is null for a Space that did not come from 1.x. */
  record(upgradedAt: number | null): void;
  /** When the 30 days end, or null for a Space that has none (or whose record no longer opens: the closed choice). */
  endsAt(): number | null;
  /** True once, from 7 days before the end until the end, until `reminded` is called. */
  reminderDue(now: number): boolean;
  reminded(): void;
}

export function openOrigin(kv: KeyValue, rootKey: Uint8Array | string): SpaceOrigin {
  const kek = hkdf32(rootKey, "vyre/license/v1", "origin");
  const endsAt = (): number | null => {
    const stored = kv.get(SLOT);
    if (stored === null) return null;
    let at: unknown;
    try {
      at = (JSON.parse(aesUnwrap(kek, JSON.parse(stored) as Box, AAD).toString("utf8")) as { upgradedAt?: unknown }).upgradedAt;
    } catch {
      return null;
    }
    return typeof at === "number" ? at + UPGRADE_DAYS * DAY_MS : null;
  };
  return Object.freeze({
    endsAt,
    record(upgradedAt: number | null): void {
      if (kv.get(SLOT) !== null) return;
      kv.set(SLOT, JSON.stringify(aesWrap(kek, new TextEncoder().encode(JSON.stringify({ upgradedAt })), AAD)));
    },
    reminderDue(now: number): boolean {
      const end = endsAt();
      return end !== null && now < end && now >= end - UPGRADE_REMIND_DAYS * DAY_MS && kv.get(REMINDED) === null;
    },
    reminded: () => kv.set(REMINDED, "1"),
  });
}
