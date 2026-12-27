// Slice 2: the rule at the door. Each test fails when the protection it names is removed.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { ed25519Pair } from "../src/seal/box.ts";
import { DAY_MS, GRACE_DAYS, LICENSE_DAYS, encodeLicense, signLicense } from "../src/license/file.ts";
import type { LicenseBody } from "../src/license/file.ts";
import { createLicenseKeeper } from "../src/license/keeper.ts";
import type { LicenseNotice } from "../src/license/keeper.ts";
import type { KeyValue } from "../src/license/keys.ts";
import { mayStart, onlyEnds, startsWork, stateAt } from "../src/license/rule.ts";

const vyre = ed25519Pair();
const other = ed25519Pair();
const ROOT = "r".repeat(32);

const mem = (): KeyValue & { rows: Map<string, string> } => {
  const rows = new Map<string, string>();
  return { rows, get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
};

function space(vyrePublicKey = vyre.pub) {
  const clock = createTestClock();
  const kv = mem();
  const notices: LicenseNotice[] = [];
  const open = () => createLicenseKeeper({ kv, rootKey: ROOT, clock, vyrePublicKey, notify: (n) => void notices.push(n) });
  const keeper = open();
  keeper.status();
  assert.deepEqual(notices.map((n) => n.state), ["none"], "a Space with no license says so once, at its first look");
  notices.length = 0;
  const issue = (over: Partial<LicenseBody> = {}, seed = vyre.seed): string => {
    const at = clock.now();
    return encodeLicense(
      signLicense(
        {
          id: `lic_${at}`,
          space: "spc_aaaaaaaaaaaa",
          customer: "Test Firm",
          seats: 3,
          features: ["agents"],
          issuedAt: at,
          expiresAt: at + LICENSE_DAYS * DAY_MS,
          spaceKey: keeper.status().spaceKey,
          ...over,
        },
        seed,
      ),
    );
  };
  return { clock, kv, notices, keeper, issue, open };
}

const WORK = { cap: "notes.create", effects: "write" } as const;
const READ = { cap: "notes.list", effects: "read" } as const;
const EXPORT = { cap: "records.export", effects: "read" } as const;
const WRITE_EXPORT = { cap: "backup.export_start", effects: "write" } as const;
const SEND = { cap: "mail.send", effects: "outward" } as const;

test("the state follows the license's age: 30 days active, 14 days grace, then lapsed", () => {
  const s = space();
  const raw = s.issue();
  const ok = s.keeper.install(raw);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  const b = ok.body;
  assert.equal(stateAt(b, b.expiresAt - 1), "active");
  assert.equal(stateAt(b, b.expiresAt), "grace");
  assert.equal(stateAt(b, b.expiresAt + GRACE_DAYS * DAY_MS - 1), "grace");
  assert.equal(stateAt(b, b.expiresAt + GRACE_DAYS * DAY_MS), "lapsed");
  assert.equal(stateAt(null, b.issuedAt), "none");
  assert.equal(stateAt(b, b.issuedAt, true), "lapsed", "a revoked license has no grace");
});

test("a read or an export never needs a license; starting work does", () => {
  assert.equal(startsWork(READ), false);
  assert.equal(startsWork(EXPORT), false);
  assert.equal(startsWork(WRITE_EXPORT), false, "an export that is a write is still an export");
  assert.equal(startsWork(WORK), true);
  assert.equal(startsWork(SEND), true);
  assert.equal(startsWork({ cap: "records.export", effects: "outward" }), true, "an outward call named export is not an export");
  assert.equal(startsWork({ cap: "engine.turn.start", effects: "write" }), true);
  for (const state of ["none", "lapsed"] as const) {
    assert.equal(mayStart(state, READ), true, state);
    assert.equal(mayStart(state, EXPORT), true, state);
    assert.equal(mayStart(state, WORK), false, state);
    assert.equal(mayStart(state, SEND), false, state);
  }
  for (const state of ["active", "grace"] as const) assert.equal(mayStart(state, WORK), true, state);
});

test("a person can always sign in, sign out, cut off a lost device and enter a license", () => {
  for (const cap of ["identity.sign_in", "identity.sign_out", "devices.revoke", "license.install"])
    assert.equal(startsWork({ cap, effects: "write" }), false, cap);
  assert.equal(startsWork({ cap: "identityx.thing", effects: "write" }), true, "a prefix is a whole word");
});

test("with no license, work is refused and reads and exports work", () => {
  const { keeper } = space();
  assert.equal(keeper.gate(WORK).ok, false);
  assert.equal(keeper.gate(SEND).ok, false);
  assert.equal(keeper.gate(READ).ok, true);
  assert.equal(keeper.gate(EXPORT).ok, true);
});

test("an active license lets work start", () => {
  const { keeper, issue } = space();
  assert.equal(keeper.install(issue()).ok, true);
  assert.equal(keeper.gate(WORK).ok, true);
  assert.equal(keeper.status().state, "active");
  assert.equal(keeper.status().notice, null);
});

test("after expiry everything works for 14 days with a plain notice from day one, then work stops", () => {
  const { keeper, issue, clock, notices } = space();
  keeper.install(issue());
  clock.advance(LICENSE_DAYS * DAY_MS + 1);
  assert.equal(keeper.gate(WORK).ok, true, "grace: work still starts");
  assert.equal(keeper.gate(SEND).ok, true);
  assert.equal(keeper.status().state, "grace");
  assert.match(keeper.status().notice ?? "", /14 more days/);
  assert.equal(notices.length, 1, "the notice is raised on the first day");
  assert.equal(notices[0]?.state, "grace");
  clock.advance(GRACE_DAYS * DAY_MS);
  const refused = keeper.gate(WORK);
  assert.equal(refused.ok, false);
  assert.equal(keeper.gate(SEND).ok, false);
  assert.equal(keeper.gate(READ).ok, true, "reads keep working forever");
  assert.equal(keeper.gate(EXPORT).ok, true, "exports keep working forever");
  clock.advance(3650 * DAY_MS);
  assert.equal(keeper.gate(READ).ok, true);
  assert.equal(keeper.gate(WRITE_EXPORT).ok, true);
});

test("a lapse raises one notice however many calls are refused", () => {
  const { keeper, issue, clock, notices } = space();
  keeper.install(issue());
  clock.advance((LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 1);
  for (let i = 0; i < 20; i++) keeper.gate(WORK);
  assert.deepEqual(notices.map((n) => n.state), ["lapsed"]);
  assert.match(notices[0]?.text ?? "", /read, export, edit and delete/);
});

test("paying again resumes everything where it was", () => {
  const { keeper, issue, clock, notices } = space();
  keeper.install(issue());
  clock.advance((LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 5);
  assert.equal(keeper.gate(WORK).ok, false);
  assert.equal(keeper.install(issue()).ok, true);
  assert.equal(keeper.gate(WORK).ok, true);
  clock.advance((LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 5);
  keeper.gate(WORK);
  assert.deepEqual(notices.map((n) => n.state), ["lapsed", "lapsed"], "a second lapse is a new notice");
});

test("setting the computer's clock back does not revive a lapsed license", () => {
  const { keeper, issue, clock, kv, open } = space();
  keeper.install(issue());
  clock.advance((LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 5);
  assert.equal(keeper.gate(WORK).ok, false);
  clock.set(clock.now() - 60 * DAY_MS);
  assert.equal(keeper.gate(WORK).ok, false, "same keeper");
  kv.set("license.seen", String(clock.now() + 60 * DAY_MS));
  assert.equal(open().gate(WORK).ok, false, "after a restart, from the saved latest time");
});

test("the latest time seen is saved within a minute, so restarting often does not stop an ended license ageing", () => {
  const { keeper, issue, clock, kv, open } = space();
  keeper.install(issue());
  clock.advance((LICENSE_DAYS + GRACE_DAYS) * DAY_MS - 30 * 60_000);
  keeper.status();
  clock.advance(5 * 60_000);
  keeper.status();
  assert.equal(Number(kv.get("license.seen")), clock.now());
  clock.set(clock.now() - 60 * DAY_MS);
  assert.ok(open().status().state === "grace", "a restart counts on from the saved time, not from the set-back clock");
});

test("the license survives a restart and a changed stored file is not trusted", () => {
  const { keeper, issue, kv, open } = space();
  keeper.install(issue());
  assert.equal(open().status().state, "active");
  const stored = JSON.parse(kv.get("license.file") ?? "{}") as { body: LicenseBody };
  stored.body.seats = 9999;
  kv.set("license.file", JSON.stringify(stored));
  assert.equal(open().status().state, "none", "a hand-edited file counts as no license");
  assert.equal(open().gate(WORK).ok, false);
});

test("an upload that is not genuine, not for this Space, older or already ended changes nothing", () => {
  const { keeper, issue, clock, kv } = space();
  assert.equal(keeper.install(issue()).ok, true);
  const before = kv.get("license.file");
  const bad: Array<[string, string, string]> = [
    ["another signer", issue({}, other.seed), "bad_signature"],
    ["another Space", issue({ spaceKey: ed25519Pair().pub }), "wrong_space_key"],
    ["garbage", "hello", "unreadable"],
    ["ended", issue({ issuedAt: clock.now() - 90 * DAY_MS, expiresAt: clock.now() - 40 * DAY_MS }), "ended"],
    ["older", issue({ issuedAt: clock.now() - 5 * DAY_MS, expiresAt: clock.now() + 25 * DAY_MS, id: "lic_old" }), "older"],
  ];
  for (const [name, raw, reason] of bad) {
    const r = keeper.install(raw);
    assert.equal(r.ok, false, name);
    if (!r.ok) {
      assert.equal(r.reason, reason, name);
      assert.ok(r.text.length > 10, name);
    }
  }
  assert.equal(kv.get("license.file"), before, "nothing was stored");
});

test("a build with no Vyre key never has a license", () => {
  const s = space("");
  assert.equal(s.keeper.install(s.issue()).ok, false);
  assert.equal(s.keeper.gate(WORK).ok, false);
});

test("the notice and the refusal never carry a key or a license code", () => {
  const { keeper, issue, clock } = space();
  keeper.install(issue());
  clock.advance((LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 5);
  const r = keeper.gate(WORK);
  const text = JSON.stringify([r, keeper.status().notice]);
  assert.equal(text.includes(keeper.status().spaceKey), false);
  assert.equal(text.includes("lic_"), false);
});

test("with no license nobody gets an AI answer, though finishing one's own work stays open", () => {
  const { keeper, issue } = space();
  const askAi = (caller: string, callerId?: string) => keeper.gate({ cap: "engine.complete", effects: "outward", caller, ...(callerId ? { callerId } : {}), inside: "search.ask" }).ok;
  assert.equal(askAi("person"), false);
  assert.equal(askAi("agent"), false);
  assert.equal(askAi("service", "svc_engine"), false, "a summary or a title of Vyre's own is an AI answer too");
  assert.equal(keeper.gate({ cap: "tasks.complete", effects: "write", caller: "person" }).ok, true);
  keeper.install(issue());
  assert.equal(askAi("person"), true);
});

test("with no license a person ticks off, dismisses, cancels and pauses; the same calls still start nothing", () => {
  const { keeper } = space();
  const press = (cap: string, input: unknown, caller = "person", step = false) =>
    keeper.gate({ cap, effects: "write", caller, step, ends: onlyEnds(cap, input) }).ok;
  for (const action of ["complete", "dismiss", "cannot", "cancel"]) {
    assert.equal(press("tasks.act", { action }), true, action);
    assert.equal(press("tasks.act", { action }, "agent"), false, `${action}, by an agent`);
    assert.equal(press("tasks.act", { action }, "service"), false, `${action}, by a service somebody made`);
    assert.equal(press("tasks.act", { action }, "person", true), false, `${action}, in an automation`);
  }
  for (const action of ["approve", "answer", "resolved", "start", "submit", "reopen", "reject", "send_back", "Complete", "", undefined, ["complete"]])
    assert.equal(press("tasks.act", { action }), false, String(action));
  assert.equal(press("automations.set_enabled", { enabled: false }), true);
  assert.equal(press("automations.set_enabled", { enabled: false }, "agent"), false);
  for (const enabled of [true, undefined, null, 0, "", "false"]) assert.equal(press("automations.set_enabled", { enabled }), false, String(enabled));
  for (const input of [undefined, null, "complete", 7]) assert.equal(press("tasks.act", input), false, String(input));
  assert.equal(press("tasks.create", { action: "complete", enabled: false }), false, "the words mean something only in their own call");
});

test("a person can report a problem with no license, and that opens nothing else", () => {
  const { keeper } = space();
  const card = { cap: "tasks.create", effects: "write", inside: "reports.submit" } as const;
  const send = { cap: "reports.send_to_vyre", effects: "outward" } as const;
  assert.equal(keeper.gate({ cap: "reports.submit", effects: "write", caller: "person" }).ok, true);
  assert.equal(keeper.gate({ ...card, caller: "person" }).ok, true, "the review card a report makes");
  assert.equal(keeper.gate({ ...send, caller: "person", inside: "reports.submit" }).ok, true);
  assert.equal(keeper.gate({ ...send, caller: "person" }).ok, true, "an admin sending it later");
  assert.equal(keeper.gate({ cap: "tasks.create", effects: "write", caller: "person" }).ok, false, "any other card");
  assert.equal(keeper.gate({ ...card, inside: "forms.submit", caller: "person" }).ok, false);
  assert.equal(keeper.gate({ ...card, caller: "agent" }).ok, false);
  assert.equal(keeper.gate({ ...send, caller: "agent" }).ok, false);
  assert.equal(keeper.gate({ ...card, caller: "person", step: true }).ok, false, "an automation");
});

test("a new company that left the code for later reads that tasks and projects wait for it too, and who enters it where", () => {
  const { keeper } = space();
  const r = keeper.gate({ cap: "tasks.create", effects: "write", caller: "person" });
  assert.equal(r.ok, false);
  const said = r.ok ? "" : r.text;
  assert.match(said, /no Vyre license yet/);
  assert.match(said, /Tasks, projects, agents and automations start once an owner or admin enters the license code in Settings, under General\./);
  assert.equal(keeper.status().notice, said);
});
