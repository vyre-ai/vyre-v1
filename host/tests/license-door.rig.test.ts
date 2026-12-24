// The license rule through the real door (host/src/invoke.ts createInvoke) with the real keeper. Needs InvokeDeps.license,
// the hook added on v2-door. Each case fails when the rule at the door is taken out.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createIdempotency } from "../../kernel/src/idempotency/index.ts";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { DAY_MS, GRACE_DAYS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";
import { createLicenseKeeper } from "../../kernel/src/license/keeper.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import { createLicenseDoor } from "../src/license-door.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const vyre = ed25519Pair();
const OWNER = "usr_olivia";
const AGENT = "agt_lead";
const SPACE = "spc_sim";

const cap = (name: string, effects: "read" | "write" | "outward", over: Partial<CapabilityDef> = {}): CapabilityDef =>
  ({
    v: 1,
    name,
    summary: name,
    input: { type: "object" },
    output: { type: "object" },
    errors: [],
    resource: { type: "space" },
    permission: null,
    level: "use",
    risk: "low",
    effects,
    emits: [],
    idempotency: effects === "read" ? "none" : "key",
    surfaces: {},
    examples: [],
    ...over,
  }) as unknown as CapabilityDef;

function rig(withRule: boolean) {
  const clock = createTestClock();
  const snap = new AccessSnapshot();
  snap.putRole({ id: "rol_owner", clearance: 3, perms: [], name: "Owner" });
  snap.putPrincipal({ id: OWNER, kind: "person", status: "active", name: OWNER });
  snap.addPrincipalRole({ holder: OWNER, role: "rol_owner" });
  snap.putPrincipal({ id: AGENT, kind: "agent", owner: OWNER, status: "active", name: "Lead" });
  snap.putResource({ id: SPACE, type: "space", parent_id: null, label: 0, owner_id: OWNER, holds: 0 });
  for (const who of [OWNER, AGENT])
    snap.putGrant({ id: `g_${who}`, subject_kind: "actor", subject_id: who, resource_type: "space", resource_id: SPACE, level: "use" });
  const rows = new Map<string, string>();
  const kv = { get: (k: string) => rows.get(k) ?? null, set: (k: string, v: string) => void rows.set(k, v) };
  const keeper = createLicenseKeeper({ kv, rootKey: "r".repeat(32), clock, vyrePublicKey: vyre.pub });
  const ran: string[] = [];
  const names = [
    cap("notes.create", "write"),
    cap("tasks.create", "write"),
    cap("mail.sync_pull", "write"),
    cap("notes.list", "read"),
    cap("records.export", "read"),
    cap("backup.export_start", "write"),
    cap("identity.sign_in", "write"),
    cap("mail.send", "outward", { gate: { act: "none", reason: "test" } as never }),
  ];
  const store = new Map<string, { hash: string; result: unknown }>();
  const deps: InvokeDeps = {
    caps: indexCapabilities(names),
    validateInput: () => [],
    authorize: (req) => authorize(snap, req),
    handler: (c) => () => (ran.push(c), { ok: true }),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })) as never,
    idem: createIdempotency({
      get: (k) => store.get(k) ?? null,
      put: (k, _p, _c, rec) => {
        if (!store.has(k)) store.set(k, rec as { hash: string; result: unknown });
      },
      settle: (k, _p, _c, rec) => {
        store.set(k, rec as { hash: string; result: unknown });
      },
      release: (k) => {
        store.delete(k);
      },
    }),
    rate: createRateLimiter(),
    now: () => clock.now(),
    ...(withRule ? { license: createLicenseDoor(keeper) } : {}),
  } as InvokeDeps;
  const invoke = createInvoke(deps);
  let n = 0;
  const call = (name: string, seed: CtxSeed) => invoke(name, { idempotencyKey: `k${++n}` }, seed);
  const person: CtxSeed = { space: SPACE, principal: { kind: "person", id: OWNER } };
  const agent: CtxSeed = { space: SPACE, principal: { kind: "agent", id: AGENT }, actingFor: OWNER };
  const license = () => {
    const at = clock.now();
    return encodeLicense(
      signLicense(
        { id: `lic_${at}`, space: "spc_a", customer: "T", seats: 1, features: [], issuedAt: at, expiresAt: at + LICENSE_DAYS * DAY_MS, spaceKey: keeper.status().spaceKey },
        vyre.seed,
      ),
    );
  };
  return { clock, keeper, ran, call, person, agent, license };
}

const refused = (e: unknown): boolean => (e as { error?: { code?: string } }).error?.code === "permission.license_required";

test("with no license the door refuses work that runs from a person, and work from an agent and an automation, and the handler never runs", async () => {
  const r = rig(true);
  await assert.rejects(r.call("tasks.create", r.person), refused);
  await assert.rejects(r.call("mail.send", r.person), refused);
  await assert.rejects(r.call("notes.create", r.agent), refused);
  await assert.rejects(r.call("notes.create", { ...r.person, step: { runId: "run_1", stepId: "s1" } as never }), refused);
  assert.deepEqual(r.ran, []);
});

test("with no license a read, an export and signing in still work", async () => {
  const r = rig(true);
  for (const name of ["notes.list", "records.export", "backup.export_start", "identity.sign_in"]) await r.call(name, r.person);
  await r.call("notes.list", r.agent);
  assert.deepEqual(r.ran, ["notes.list", "records.export", "backup.export_start", "identity.sign_in", "notes.list"]);
});

test("a license starts work, grace keeps it going, and a lapse stops it with reads and exports left", async () => {
  const r = rig(true);
  assert.equal(r.keeper.install(r.license()).ok, true);
  await r.call("tasks.create", r.person);
  r.clock.advance(LICENSE_DAYS * DAY_MS + DAY_MS);
  await r.call("notes.create", r.agent);
  r.clock.advance(GRACE_DAYS * DAY_MS);
  await assert.rejects(r.call("notes.create", r.agent), refused);
  await assert.rejects(r.call("mail.send", r.person), refused);
  await r.call("notes.list", r.person);
  await r.call("records.export", r.person);
  assert.equal(r.keeper.install(r.license()).ok, true, "paying again");
  await r.call("notes.create", r.agent);
});

test("without the hook the same door runs everything: the refusal above is the hook's doing", async () => {
  const r = rig(false);
  await r.call("notes.create", r.person);
  assert.deepEqual(r.ran, ["notes.create"]);
});

test("on a lapsed Space the host's own services keep their upkeep (mail pull, sync, the engine) and a tenant's service does not", async () => {
  const r = rig(true);
  const as = (id: string): CtxSeed => ({ space: SPACE, principal: { kind: "service", id }, preAuth: true }) as CtxSeed;
  for (const id of ["svc_host", "svc_sync", "svc_engine"]) await r.call("mail.sync_pull", as(id));
  assert.deepEqual(r.ran, ["mail.sync_pull", "mail.sync_pull", "mail.sync_pull"]);
  for (const id of ["svc_form_ab12", `svc_${"c".repeat(32)}`, "svc_site_0f"]) await assert.rejects(r.call("mail.sync_pull", as(id)), refused, id);
  await assert.rejects(r.call("mail.sync_pull", { ...as("svc_host"), step: { runId: "run_1", stepId: "s1" } as never }), refused, "an automation step run as the host is still work");
  assert.equal(r.ran.length, 3);
});
