// One person on their own computer needs no license. Taking `free` out of the keeper or the rule fails these.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { ed25519Pair } from "../src/seal/box.ts";
import { DAY_MS, LICENSE_DAYS, encodeLicense, signLicense } from "../src/license/file.ts";
import { createLicenseKeeper } from "../src/license/keeper.ts";
import type { LicenseNotice } from "../src/license/keeper.ts";

const vyre = ed25519Pair();
const WORK = { cap: "tasks.create", effects: "write", caller: "person", step: false } as const;
const SERVER = ["network.server_join_code", "network.my_computer_code", "network.peer_server_code"].map((cap) => ({ cap, effects: "write", caller: "person", step: false }) as const);
const AGENT = { cap: "tasks.create", effects: "write", caller: "agent", step: true } as const;

function space() {
  const clock = createTestClock();
  const rows = new Map<string, string>();
  const notices: LicenseNotice[] = [];
  const who = { alone: true };
  const keeper = createLicenseKeeper({
    kv: { get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) },
    rootKey: "r".repeat(32), clock, vyrePublicKey: vyre.pub, free: () => who.alone, notify: (n) => void notices.push(n),
  });
  const file = () => encodeLicense(signLicense({ id: `lic_${clock.now()}`, space: "spc_a", customer: "Acme", seats: 3, features: [], issuedAt: clock.now(), expiresAt: clock.now() + LICENSE_DAYS * DAY_MS, spaceKey: keeper.status().spaceKey }, vyre.seed));
  return { clock, notices, who, keeper, file };
}

test("one person alone works for as long as they like, and nothing is ever said about a license", () => {
  const s = space();
  for (const days of [0, 60, 400]) {
    s.clock.advance(days * DAY_MS);
    assert.deepEqual([s.keeper.status().state, s.keeper.status().notice, s.keeper.gate(WORK).ok, s.keeper.gate(AGENT).ok], ["free", null, true, true]);
  }
  assert.deepEqual(s.notices, []);
});

test("a second person without a license stops new work, and one person alone again has it back", () => {
  const s = space();
  s.who.alone = false;
  assert.deepEqual([s.keeper.status().state, s.keeper.gate(WORK).ok], ["none", false]);
  s.who.alone = true;
  assert.deepEqual([s.keeper.status().state, s.keeper.gate(WORK).ok], ["free", true]);
});

test("a license that works says how many people there may be, and one that ran out takes nothing from a person alone", () => {
  const s = space();
  assert.equal(s.keeper.install(s.file()).ok, true);
  assert.deepEqual([s.keeper.status().state, s.keeper.status().seats], ["active", 3]);
  s.clock.advance((LICENSE_DAYS + 1) * DAY_MS);
  const ended = s.keeper.status();
  assert.deepEqual([ended.state, ended.seats, ended.graceDaysLeft], ["grace", 3, 13], "the extra days count for a person alone too: they may still invite");
  assert.match(ended.notice ?? "", /You can still invite people for 13 more days/);
  assert.equal(s.notices.length, 1, "told from the first day");
  s.who.alone = false;
  assert.match(s.keeper.status().notice ?? "", /Everything keeps working for 13 more days/);
  s.who.alone = true;
  s.clock.advance(14 * DAY_MS);
  assert.deepEqual([s.keeper.status().state, s.keeper.status().notice], ["free", null]);
  s.who.alone = false;
  s.clock.advance(60 * DAY_MS);
  assert.equal(s.keeper.status().state, "lapsed");
  s.who.alone = true;
  assert.equal(s.keeper.gate(WORK).ok, true);
});

test("a person alone who comes from Vyre 1 has the 30 days in which they may invite, and reads nothing about them", () => {
  const s = space();
  s.keeper.cameFrom(true);
  s.clock.advance(25 * DAY_MS);
  const now = s.keeper.status();
  assert.deepEqual([now.state, now.notice, now.graceDaysLeft, s.keeper.upgradeReminder(), s.notices], ["grace", null, null, null, []]);
  s.who.alone = false;
  assert.notEqual(s.keeper.upgradeReminder(), null);
  assert.match(s.keeper.status().notice ?? "", /came from Vyre 1/);
  assert.equal(s.notices.length, 1, "told when the second person is in");
  s.who.alone = true;
  s.clock.advance(6 * DAY_MS);
  assert.deepEqual([s.keeper.status().state, s.keeper.status().notice], ["free", null]);
});

test("connecting a server needs a license, also for one person; the extra days still count", () => {
  const s = space();
  const refused = (): string[] => SERVER.map((c) => s.keeper.gate(c)).map((r) => (r.ok ? "ok" : r.text));
  assert.match(refused().join("\n"), /^(Connecting a server needs a Vyre license.*\n?){3}$/);
  s.who.alone = false;
  assert.ok(!refused().includes("ok"));
  s.keeper.install(s.file());
  assert.deepEqual(refused(), ["ok", "ok", "ok"]);
  s.clock.advance((LICENSE_DAYS + 1) * DAY_MS);
  assert.deepEqual(refused(), ["ok", "ok", "ok"]);
});
