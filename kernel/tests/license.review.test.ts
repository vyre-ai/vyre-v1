// The review's findings (REVIEW-v2-license): a lapse is keyed on who calls, a clock that jumped ahead recovers on the next online
// renewal, and every cancelled license stays cancelled.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { ed25519Pair } from "../src/seal/box.ts";
import { DAY_MS, GRACE_DAYS, LICENSE_DAYS, encodeLicense, signLicense } from "../src/license/file.ts";
import { createLicenseKeeper } from "../src/license/keeper.ts";
import type { KeyValue } from "../src/license/keys.ts";
import { mayStart, runsWork, startsWork } from "../src/license/rule.ts";
import type { CallFacts } from "../src/license/rule.ts";
import { signRevocation } from "../src/license/revoke.ts";

const vyre = ed25519Pair();
const mem = (): KeyValue => {
  const rows = new Map<string, string>();
  return { get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
};
const make = () => {
  const clock = createTestClock();
  const kv = mem();
  const open = () => createLicenseKeeper({ kv, rootKey: "r".repeat(32), clock, vyrePublicKey: vyre.pub });
  const keeper = open();
  const file = (issuedAt: number, id = "lic_1", nonce?: string) =>
    encodeLicense(signLicense({ id, space: "spc_a", customer: "T", seats: 3, features: [], issuedAt, expiresAt: issuedAt + LICENSE_DAYS * DAY_MS, spaceKey: keeper.status().spaceKey, ...(nonce ? { nonce } : {}) }, vyre.seed));
  return { clock, kv, keeper, open, file };
};
const call = (cap: string, caller: string, effects: "read" | "write" | "outward" = "write", step = false) => ({ cap, effects, caller, step });

test("with no active license: agents and automations stop, a person keeps their own edits and deletes, new work that runs is refused", () => {
  for (const state of ["none", "lapsed"] as const) {
    const ok = (c: CallFacts) => mayStart(state, c);
    for (const own of ["notes.create", "files.delete", "tasks.delete", "access.revoke", "vault.item.put", "updates.apply", "backup.run", "automations.delete", "projects.archive", "runs.stop"])
      assert.equal(ok(call(own, "person", own === "backup.run" ? "outward" : "write")), true, `person ${own}`);
    for (const work of ["projects.create", "tasks.create", "tasks.assign", "automations.create", "automations.fire", "journeys.start", "runs.start", "goals.create", "computers.provision"])
      assert.equal(ok(call(work, "person")), false, `person ${work}`);
    assert.equal(ok(call("mail.send", "person", "outward")), false, "a send");
    for (const caller of ["agent", "actor"]) for (const cap of ["notes.create", "files.write", "chat.post", "tasks.create"]) assert.equal(ok(call(cap, caller)), false, `${caller} ${cap}`);
    assert.equal(ok(call("notes.create", "person", "write", true)), false, "an automation step, even as a person");
    assert.equal(ok(call("notes.create", "service", "write", true)), false);
    assert.equal(ok(call("host.hook.call.access.sync", "service")), true, "the host's own upkeep");
    assert.equal(ok({ cap: "notes.create", effects: "write" }), false, "no caller named is treated as an agent");
    assert.equal(ok(call("notes.list", "agent", "read")), true);
    assert.equal(ok(call("records.export", "agent", "read")), true);
  }
  for (const state of ["active", "grace", "dev"] as const) assert.equal(mayStart(state, call("tasks.create", "agent")), true, state);
});

test("what a person may start without a license is exactly the list: removing a name from it changes the answer", () => {
  assert.equal(runsWork({ cap: "tasks.create", effects: "write" }), true);
  assert.equal(runsWork({ cap: "tasks.delete", effects: "write" }), false);
  assert.equal(runsWork({ cap: "notes.create", effects: "write" }), false);
  assert.equal(startsWork({ cap: "providers.add", effects: "write" }), false, "AI accounts are first-run");
  assert.equal(startsWork({ cap: "agents.create", effects: "write" }), false);
  assert.equal(startsWork({ cap: "agents.run", effects: "write" }), true);
});

test("a clock that jumped a year ahead pins nothing for good: the next online renewal puts Vyre's time back", () => {
  const w = make();
  const real = w.clock.now();
  assert.equal(w.keeper.install(w.file(real)).ok, true);
  w.clock.advance(400 * DAY_MS);
  assert.equal(w.keeper.status().state, "lapsed", "the jump reads as a lapse");
  assert.equal(w.keeper.gate(call("tasks.create", "person")).ok, false);
  const back = w.keeper.install(w.file(real + DAY_MS, "lic_1", "NONCE0123456789abcdef"), { sentNonce: "NONCE0123456789abcdef" });
  assert.equal(back.ok, true, "the renewed file is not refused as ended");
  assert.equal(w.keeper.status().state, "active", "Vyre's signed time outranks the local clock");
  assert.equal(w.keeper.gate(call("tasks.create", "person")).ok, true);
  w.clock.advance(DAY_MS);
  assert.equal(w.keeper.status().state, "active", "and time goes on from there");
  assert.equal(w.open().status().state, "lapsed", "after a restart the Space asks Vyre again before it trusts its own clock");
});

test("a forward jump alone cannot push the trusted time past the end of the grace of the license held, and setting the clock right frees it", () => {
  const w = make();
  const real = w.clock.now();
  w.keeper.install(w.file(real));
  w.clock.advance(5000 * DAY_MS);
  w.keeper.status();
  w.clock.set(real + 40 * DAY_MS);
  assert.equal(w.keeper.status().state, "lapsed", "still pinned to the cap, not to 5000 days");
  assert.equal(w.keeper.install(w.file(real + 41 * DAY_MS, "lic_2")).ok, true, "a hand-uploaded file is accepted, not refused as ended");
  assert.ok(w.keeper.now() <= real + (LICENSE_DAYS + GRACE_DAYS + 3) * DAY_MS + 41 * DAY_MS);
});

test("a local file or a local clock cannot reset the time: only a file from Vyre's service does, and only to its signed time", () => {
  const w = make();
  const real = w.clock.now();
  w.keeper.install(w.file(real));
  w.clock.advance((LICENSE_DAYS + GRACE_DAYS + 1) * DAY_MS);
  w.keeper.status();
  w.clock.set(real);
  assert.equal(w.keeper.status().state, "lapsed", "setting the clock back does nothing");
  w.keeper.install(w.file(real + 100 * DAY_MS, "lic_9"));
  assert.ok(w.keeper.now() >= real + (LICENSE_DAYS + GRACE_DAYS) * DAY_MS, "an uploaded file does not move time back");
});

test("every cancelled license stays cancelled, however many there have been", () => {
  const w = make();
  const key = w.keeper.status().spaceKey;
  for (let i = 0; i < 70; i++) assert.equal(w.keeper.revoke(signRevocation({ id: `lic_${i}`, spaceKey: key, at: w.clock.now() }, vyre.seed)), true);
  const again = w.open();
  for (const i of [0, 1, 69]) assert.equal(again.install(w.file(w.clock.now(), `lic_${i}`)).ok, false, `lic_${i}`);
  assert.equal(again.install(w.file(w.clock.now(), "lic_new")).ok, true);
});

test("a file from the network is accepted only with the number just sent and only when strictly newer: an old file replayed cannot reset time or revive a license", () => {
  const w = make();
  const real = w.clock.now();
  const N = "NONCE0123456789abcdef";
  assert.equal(w.keeper.install(w.file(real, "lic_1", N), { sentNonce: N }).ok, true);
  w.clock.advance(60 * DAY_MS);
  assert.equal(w.keeper.status().state, "lapsed");
  const replay = w.keeper.install(w.file(real, "lic_1", N), { sentNonce: N });
  assert.deepEqual(replay.ok === false && replay.reason, "older", "the same file again: not newer");
  const wrongNonce = w.keeper.install(w.file(real + DAY_MS, "lic_1", "OTHER0123456789abcdef"), { sentNonce: N });
  assert.deepEqual(wrongNonce.ok === false && wrongNonce.reason, "stale", "a newer file with another number");
  const none = w.keeper.install(w.file(real + DAY_MS, "lic_1"), { sentNonce: N });
  assert.deepEqual(none.ok === false && none.reason, "stale", "a file with no number");
  assert.equal(w.keeper.status().state, "lapsed");
});

test("only the host's own services are upkeep: a service a tenant made is treated as an agent", () => {
  const up = (callerId: string | undefined, cap = "chat.post", step = false) => mayStart("lapsed", { cap, effects: "write", caller: "service", ...(callerId ? { callerId } : {}), step });
  for (const id of ["svc_host", "svc_engine", "svc_sync"]) assert.equal(up(id), true, id);
  for (const id of ["svc_form_abc", "svc_site_00ff", `svc_${"a".repeat(32)}`, "svc_other", "svc_hostile"]) assert.equal(up(id), false, id);
  assert.equal(up("svc_host", "chat.post", true), false, "a step is never upkeep");
  assert.equal(up(undefined, "host.hook.call.access.sync"), true, "no id given: only the host's own pseudo calls");
  assert.equal(up(undefined, "chat.post"), false);
});

test("a send that was waiting and waking an agent are closed for every caller; using a secret is a person's own", () => {
  for (const cap of ["connectors.outbox.retry", "agents.outside.enqueue"]) {
    for (const caller of ["person", "agent", "actor"]) assert.equal(mayStart("lapsed", { cap, effects: "write", caller }), false, `${caller} ${cap}`);
    assert.equal(mayStart("active", { cap, effects: "write", caller: "agent" }), true, `${cap} when licensed`);
  }
  for (const cap of ["vault.use", "vault.fill", "vault.inject_env", "providers.space_key.use"]) {
    assert.equal(mayStart("lapsed", { cap, effects: "write", caller: "person" }), true, `person ${cap}`);
    for (const caller of ["agent", "actor", "service"]) assert.equal(mayStart("lapsed", { cap, effects: "write", caller }), false, `${caller} ${cap}`);
    assert.equal(mayStart("lapsed", { cap, effects: "write", caller: "person", step: true }), false, `a step ${cap}`);
  }
  for (const cap of ["connectors.sync_run", "connectors.outbox.cancel", "vault.item.put", "vault.request", "providers.subscription_start", "providers.add"]) assert.equal(mayStart("lapsed", { cap, effects: "write", caller: "agent" }), true, cap);
});
