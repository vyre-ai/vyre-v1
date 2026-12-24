// Slice 2, the door side: the hook throws the shaped error, and the rule treats the real catalogue the way the design says.
import test from "node:test";
import assert from "node:assert/strict";
import { HostError } from "../src/routes/errors.ts";
import { createLicenseDoor } from "../src/license-door.ts";
import { ALWAYS_OPEN_NAMES, ALWAYS_OPEN_PREFIXES, startsWork } from "../../kernel/src/license/rule.ts";
import { registry } from "../../generated/registry.ts";

const lapsed = {
  gate: (c: { cap: string; effects: "read" | "write" | "outward" }) =>
    c.effects === "read" || c.cap.startsWith("license.")
      ? ({ ok: true } as const)
      : ({ ok: false, state: "lapsed", text: "Your Vyre license has ended." } as const),
};

test("a refused call ends with permission.license_required, 403, in plain words", () => {
  const door = createLicenseDoor(lapsed);
  const call = { cap: "notes.create", effects: "write", caller: "agent", step: false } as const;
  assert.throws(
    () => door.gate(call, "trc_1"),
    (e: unknown) =>
      e instanceof HostError &&
      e.error.code === "permission.license_required" &&
      e.http === 403 &&
      e.error.traceId === "trc_1" &&
      e.error.message === "Your Vyre license has ended.",
  );
});

test("an allowed call returns and a read is never stopped", () => {
  const door = createLicenseDoor(lapsed);
  door.gate({ cap: "notes.list", effects: "read", caller: "person", step: false }, "trc_2");
});

type RealCap = { name: string; effects: "read" | "write" | "outward" };
const caps = registry.capabilities as RealCap[];
const facts = (c: RealCap) => ({ cap: c.name, effects: c.effects });

test("in the real catalogue no read starts work and the exports are exempt", () => {
  assert.ok(caps.length > 500, "the real catalogue was read");
  const reads = caps.filter((c) => c.effects === "read");
  assert.deepEqual(reads.filter((c) => startsWork(facts(c))).map((c) => c.name), []);
  for (const name of ["records.export", "backup.export_start", "audit.export", "logs.export", "memory.graph_export", "memory.export_markdown"]) {
    const c = caps.find((x) => x.name === name);
    assert.ok(c, `${name} exists`);
    if (c) assert.equal(startsWork(facts(c)), false, name);
  }
});

test("in the real catalogue nothing that leaves the Space is treated as an export, and sign-in is open", () => {
  const outward = caps.filter((c) => c.effects === "outward");
  assert.deepEqual(outward.filter((c) => !startsWork(facts(c))).map((c) => c.name).sort(), ["backup.run", "vault.export_env", "vault.items.export_mine"], "only a backup and an export of one's own secrets leave the Space with no license");
  const open = caps.filter((c) => c.effects !== "read" && !startsWork(facts(c))).map((c) => c.name);
  assert.ok(open.includes("identity.sign_in"));
  assert.ok(open.every((n) => ALWAYS_OPEN_NAMES.includes(n) || ALWAYS_OPEN_PREFIXES.some((p) => n.startsWith(p)) || /(^|_)export(_|$)/.test(n.slice(n.lastIndexOf(".") + 1))), "only the named groups are open");
});

test("a fresh unlicensed Space can sign in, claim itself, take people in and run first-run screens, so it can reach activation", () => {
  for (const name of ["identity.sign_in", "identity.claim_owner", "members.accept", "members.join_link.request", "spaces.onboarding.mark", "spaces.onboarding.complete", "license.activate", "license.install"]) {
    const c = caps.find((x) => x.name === name);
    assert.ok(c, `${name} exists`);
    if (c) assert.equal(startsWork(facts(c)), false, name);
  }
  assert.equal(startsWork({ cap: "projects.create", effects: "write" }), true, "a project is work that runs");
});

import { createTestClock } from "../../kernel/src/clock/index.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { DAY_MS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";
import { createLicenseKeeper } from "../../kernel/src/license/keeper.ts";

function realKeeper(seats: number) {
  const vyre = ed25519Pair();
  const clock = createTestClock();
  const rows = new Map<string, string>();
  const keeper = createLicenseKeeper({ kv: { get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) }, rootKey: "r".repeat(32), clock, vyrePublicKey: vyre.pub });
  const install = () => keeper.install(encodeLicense(signLicense({ id: "lic_1", space: "s", customer: "T", seats, features: [], issuedAt: clock.now(), expiresAt: clock.now() + LICENSE_DAYS * DAY_MS, spaceKey: keeper.status().spaceKey }, vyre.seed)));
  return { keeper, clock, install };
}
const asks = (caller: string, cap = "tasks.create", step = false) => ({ cap, effects: "write", caller, step }) as const;

test("through the real keeper: the host's upkeep goes on, a person's own edits go on, work that runs and every agent and automation stop", () => {
  const { keeper } = realKeeper(3);
  const door = createLicenseDoor(keeper);
  door.gate(asks("service", "host.hook.call.access.sync"), "t1");
  door.gate(asks("person", "notes.create"), "t2");
  for (const [who, cap, step] of [["person", "tasks.create", false], ["agent", "notes.create", false], ["actor", "notes.create", false], ["service", "notes.create", true]] as const)
    assert.throws(() => door.gate(asks(who, cap, step), "t3"), HostError, `${who} ${cap}`);
});

test("b9's first run walks through on a Space with no license: profile, AI account, first agent, invites, outside agent; what runs is refused", () => {
  const { keeper } = realKeeper(3);
  const door = createLicenseDoor(keeper);
  const firstRun = [
    "identity.claim_owner", "identity.sign_in", "spaces.update", "spaces.timezone.set", "spaces.onboarding.complete", "spaces.onboarding.dismiss", "spaces.onboarding.mark",
    "spaces.onboarding.seen", "home.dismiss_checklist", "home.mark_digest_seen", "settings.set", "settings.set_space", "providers.add", "providers.space_key.set",
    "providers.set_space_use", "providers.uses.set", "providers.subscription_start", "providers.subscription_complete", "providers.custom_add", "providers.mark_signin_needed",
    "vault.folders.create", "vault.item.put", "vault.request", "agents.create", "agents.template.apply", "agents.update", "agents.visibility.set", "agents.set_owner",
    "members.invites.create", "members.sso.set", "mcp.oauth.allow", "mcp.oauth.decline", "mcp.setup.set", "agents.outside.connect", "license.activate",
  ];
  const real = new Set(caps.map((c) => c.name));
  for (const cap of firstRun) {
    if (!real.has(cap) && !/^agents\.outside\.connect$/.test(cap)) assert.fail(`${cap} is not a real call, so the list is stale`);
    for (const caller of ["person", "agent"]) door.gate(asks(caller, cap), "t8");
  }
  for (const cap of ["projects.create", "tasks.create", "automations.create", "journeys.create"])
    assert.throws(() => door.gate(asks("person", cap), "t9"), HostError, cap);
  assert.throws(() => door.gate({ cap: "mail.send", effects: "outward", caller: "person", step: false }, "t10"), HostError);
});

test("the caller id reaches the rule when the door gives it: the host's own service passes a lapse, a tenant's does not", () => {
  const { keeper } = realKeeper(3);
  const door = createLicenseDoor(keeper);
  const svc = (callerId: string, cap = "chat.post") => ({ cap, effects: "write", caller: "service", callerId, step: false }) as const;
  for (const id of ["svc_host", "svc_engine", "svc_sync"]) door.gate(svc(id), "t11");
  for (const id of ["svc_form_abc", `svc_${"b".repeat(32)}`, "svc_site_1a"]) assert.throws(() => door.gate(svc(id), "t12"), HostError, id);
});
