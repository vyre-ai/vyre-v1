// A Space that comes from Vyre 1 works for 30 days without a code (LICENSING.md, "Upgraded from 1.x").
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { ed25519Pair } from "../src/seal/box.ts";
import { DAY_MS } from "../src/license/file.ts";
import { createLicenseKeeper } from "../src/license/keeper.ts";
import type { KeyValue } from "../src/license/keys.ts";

const vyre = ed25519Pair();
const ROOT = "r".repeat(32);
const WORK = { cap: "tasks.create", effects: "write", caller: "person" } as const;
const AGENT = { cap: "notes.create", effects: "write", caller: "agent" } as const;
const READ = { cap: "records.export", effects: "read", caller: "person" } as const;

function space() {
  const clock = createTestClock();
  const rows = new Map<string, string>();
  const kv: KeyValue = { get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
  const open = () => createLicenseKeeper({ kv, rootKey: ROOT, clock, vyrePublicKey: vyre.pub });
  return { clock, rows, open };
}

test("an upgraded Space works for 30 days, says until when and where the code goes, and then stops like any unlicensed one", () => {
  const s = space();
  const k = s.open();
  k.cameFrom(true);
  const start = s.clock.now();
  const st = k.status();
  assert.equal(st.state, "grace");
  assert.equal(st.graceDaysLeft, 30);
  assert.match(st.notice ?? "", /came from Vyre 1\. Everything keeps working until \d{1,2} [A-Z][a-z]+ \d{4}\. Enter your license code in Settings, under General/);
  assert.deepEqual([k.gate(WORK).ok, k.gate(AGENT).ok], [true, true]);
  s.clock.advance(start + 30 * DAY_MS - 1 - s.clock.now());
  assert.equal(k.gate(AGENT).ok, true, "the last moment still works");
  s.clock.advance(1);
  assert.equal(k.status().state, "none");
  assert.deepEqual([k.gate(WORK).ok, k.gate(AGENT).ok, k.gate(READ).ok], [false, false, true]);
  assert.match(k.status().notice ?? "", /30 days after your upgrade have ended/);
});

test("a new Space gets no days", () => {
  const s = space();
  const k = s.open();
  k.cameFrom(false);
  assert.equal(k.status().state, "none");
  assert.equal(k.gate(AGENT).ok, false);
});

test("the 30 days are given once: not again on a later start, not after a restart, not to a Space first seen as new", () => {
  const s = space();
  s.open().cameFrom(true);
  const start = s.clock.now();
  s.clock.advance(31 * DAY_MS);
  const again = s.open();
  again.cameFrom(true);
  assert.equal(again.status().state, "none", "winding back and upgrading again does not start a new 30 days");
  assert.ok(s.clock.now() > start);

  const fresh = space();
  fresh.open().cameFrom(false);
  const later = fresh.open();
  later.cameFrom(true);
  assert.equal(later.status().state, "none", "never later than the first start");
});

test("setting the computer clock back does not bring the days back", () => {
  const s = space();
  const k = s.open();
  k.cameFrom(true);
  s.clock.advance(31 * DAY_MS);
  assert.equal(k.status().state, "none");
  const back = createLicenseKeeper({ kv: { get: (n) => s.rows.get(n) ?? null, set: (n, v) => void s.rows.set(n, v) }, rootKey: ROOT, clock: { now: () => s.clock.now() - 20 * DAY_MS }, vyrePublicKey: vyre.pub });
  assert.equal(back.status().state, "none");
});

test("editing the kept record cannot move the date: it no longer opens and the days are gone", () => {
  const s = space();
  s.open().cameFrom(true);
  s.rows.set("license.origin", JSON.stringify({ upgradedAt: s.clock.now() + 999 * DAY_MS }));
  assert.equal(s.open().status().state, "none");
});

test("the reminder is due once, only in the last 7 days", () => {
  const s = space();
  const k = s.open();
  k.cameFrom(true);
  const end = s.clock.now() + 30 * DAY_MS;
  s.clock.advance(23 * DAY_MS - 1);
  assert.equal(k.upgradeReminder(), null);
  s.clock.advance(1);
  assert.equal(k.upgradeReminder(), end);
  k.upgradeReminded();
  assert.equal(s.open().upgradeReminder(), null);
});

test("the note an erase makes that it ran goes through for a person, and only from inside the erase", () => {
  const k = space().open();
  k.cameFrom(false);
  const note = { cap: "runs.start", effects: "write", caller: "person" } as const;
  assert.equal(k.gate(note).ok, false);
  assert.equal(k.gate({ ...note, inside: "notes.create" }).ok, false);
  assert.equal(k.gate({ ...note, inside: "governance.erase.apply" }).ok, true);
  assert.equal(k.gate({ ...note, caller: "agent", inside: "governance.erase.apply" }).ok, false);
  assert.equal(k.gate({ cap: "governance.erase.apply", effects: "write", caller: "person" }).ok, true);
});
