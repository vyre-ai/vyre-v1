// The setup grant and its limits (door review N-B, 18 Dec): only an owner or admin gives it, it ends after a day and only its giver renews it, it is never wider than its giver, an authority act under it is
// written down with the giver named, and once it has ended the agent is held like any other. Each test fails when its protection is taken out.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { harness, eventErrors, contractErrors } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { ensure, loadGenerated } from "../projections.ts";
import { insertGrant } from "../oauth.ts";
import { CALL_GRACE_MS, SETUP_TTL_MS, hasSetup, noteSetupUse, putSetup, setupGrantFor, setupTerms } from "../setup-grant.ts";
import { setupCovers } from "../../../agent/src/mcp/outside.ts";
import type { McpCaller } from "../../../agent/src/mcp/types.ts";

type Res = Record<string, unknown>;
const h = handlers as unknown as Record<string, (ctx: unknown, input: Record<string, unknown>) => Promise<Res> | Res>;
const AGENT = "agt_simba";
const OWNER = "usr_dana";
const ADMIN = "usr_ali";
const MEMBER = "usr_mo";
const DAY = SETUP_TTL_MS;

/** A Space with one outside agent that `person` owns. Holders of the manage right are the owner and the admin. */
function space(person = OWNER, o: { manage?: (who: string) => boolean } = {}) {
  const manage = o.manage ?? ((who: string) => who === OWNER || who === ADMIN);
  const hn = harness({ principal: { kind: "person", id: person } });
  hn.allowOnly((a) => a.perm !== "access.manage" || manage(hn.ctx.principal.id));
  ensure(hn.db);
  insertGrant(hn.db, {
    grantId: "ogr_1",
    clientId: "cli_1",
    clientName: "Simba",
    person: OWNER,
    agentId: AGENT,
    resource: "https://x.test/mcp",
    createdAt: hn.clock.t,
  });
  return { hn, as: (who: string) => ({ ...hn.as({ kind: "person", id: who }), authorize: ctxAuth(hn, who, manage) }) };
}
type Auth = Harness["ctx"]["authorize"];
const ctxAuth =
  (_hn: Harness, who: string, manage: (w: string) => boolean): Auth =>
  (a) => ({ effect: a.perm !== "access.manage" || manage(who) ? "allow" : "deny" });

const outside = (person = OWNER): McpCaller =>
  ({
    kind: "outside",
    principal: { kind: "agent", id: AGENT },
    actingFor: person,
    sessionId: "ses_1",
    space: "spc_mcptest",
  }) as unknown as McpCaller;

const codeOf = (e: unknown): string => (e as { error?: { code?: string }; code?: string }).error?.code ?? "?";
async function refused(f: () => unknown | Promise<unknown>): Promise<string> {
  try {
    await f();
  } catch (e) {
    return codeOf(e);
  }
  return "none";
}

// ---- 1. only an owner or admin gives it ----------------------------------------------------------------------------------------------------------------

test("a member cannot give the grant, an owner can", async () => {
  const { hn, as } = space(OWNER);
  assert.equal(await refused(() => h["mcp.setup.set"]!(as(MEMBER), { agentId: AGENT, setup: true })), "validation.not_found");
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), false, "nothing was given");
  // a member who owns the agent is told what they lack
  hn.db.run("UPDATE mcp_oauth_grants SET person = ? WHERE agent_id = ?", MEMBER, AGENT);
  assert.equal(
    await refused(() => h["mcp.setup.set"]!(as(MEMBER), { agentId: AGENT, setup: true })),
    "permission.role_lacks_permission",
  );
  assert.equal(hasSetup(hn.db, AGENT, MEMBER, hn.clock.t), false);
  hn.db.run("UPDATE mcp_oauth_grants SET person = ? WHERE agent_id = ?", OWNER, AGENT);
  const r = await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  assert.equal(r.setup, true);
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), true);
});

test("an admin cannot give or renew a grant on an agent that is someone else's; an admin can take it back", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  assert.equal(await refused(() => h["mcp.setup.set"]!(as(ADMIN), { agentId: AGENT, setup: true })), "permission.no_grant");
  assert.equal(setupTerms(hn.db, AGENT, OWNER, hn.clock.t)?.expiresAt, hn.clock.t + DAY, "the end did not move");
  await h["mcp.setup.set"]!(as(ADMIN), { agentId: AGENT, setup: false });
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), false);
});

test("an agent cannot give a grant, and a person who is acting for someone else cannot answer for them", async () => {
  const { hn } = space(OWNER);
  const agent = { ...hn.as({ kind: "agent", id: AGENT }, OWNER) };
  assert.equal(await refused(() => h["mcp.setup.set"]!(agent, { agentId: AGENT, setup: true })), "permission.no_grant");
  const through = hn.as({ kind: "person", id: ADMIN }, OWNER);
  assert.equal(await refused(() => h["mcp.setup.set"]!(through, { agentId: AGENT, setup: true })), "permission.no_grant");
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), false);
});

// ---- 2. it ends, and its giver renews it -------------------------------------------------------------------------------------------------------------

test("a grant is given for a day with its giver stored, and the list shows the giver and the end", async () => {
  const { hn, as } = space(OWNER);
  const r = await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  assert.equal(r.expiresAt, hn.clock.t + DAY);
  assert.deepEqual(contractErrors("mcp.setup.set", "out", r), []);
  const row = hn.rows("SELECT giver, given_at, expires_at FROM mcp_setup_terms WHERE agent_id = ?", AGENT)[0];
  assert.deepEqual(row, { giver: OWNER, given_at: hn.clock.t, expires_at: hn.clock.t + DAY });
  const list = (await h["mcp.connected.list"]!(as(OWNER), {})) as { agents: Array<Record<string, unknown>> };
  assert.equal(list.agents[0]?.["setup"], true);
  assert.equal(list.agents[0]?.["setupBy"], OWNER);
  assert.equal(list.agents[0]?.["setupExpiresAt"], hn.clock.t + DAY);
  assert.equal(list.agents[0]?.["setupEnded"], false);
  assert.deepEqual(contractErrors("mcp.connected.list", "out", list), []);
  const ev = hn.named("mcp.setup_changed")[0]!;
  assert.equal(ev.payload["expiresAt"], hn.clock.t + DAY);
  assert.deepEqual(eventErrors("mcp.setup_changed", ev.payload), []);
});

test("the grant is off one tick after its end, and the list says it ended", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  hn.advance(DAY - 1);
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), true, "a millisecond before");
  hn.advance(1);
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), false, "at the end");
  const list = (await h["mcp.connected.list"]!(as(OWNER), {})) as { agents: Array<Record<string, unknown>> };
  assert.equal(list.agents[0]?.["setup"], false);
  assert.equal(list.agents[0]?.["setupEnded"], true);
});

test("the giver renews it from the moment of the press; the first date it was given stays", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  const given = hn.clock.t;
  hn.advance(DAY / 2);
  const r = await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  assert.equal(r.expiresAt, hn.clock.t + DAY);
  const t = setupTerms(hn.db, AGENT, OWNER, hn.clock.t);
  assert.equal(t?.givenAt, given);
  assert.equal(t?.renewedAt, hn.clock.t);
  hn.advance(DAY - 1);
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), true, "the renewal counts");
});

test("an ended grant is given again from the press, as a new grant", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  hn.advance(DAY + 5000);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  const t = setupTerms(hn.db, AGENT, OWNER, hn.clock.t);
  assert.equal(t?.live, true);
  assert.equal(t?.givenAt, hn.clock.t);
  assert.equal(t?.renewedAt, undefined);
});

test("a grant from before terms existed has no end on record and does not apply", () => {
  const { hn } = space(OWNER);
  hn.db.run("INSERT INTO mcp_setup_grants (agent_id, person, setup, set_by, set_at) VALUES (?, ?, 1, ?, ?)", AGENT, OWNER, OWNER, 1);
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), false);
  assert.equal(setupTerms(hn.db, AGENT, OWNER, hn.clock.t)?.lapsed, true);
});

test("a grant whose giver is not the person the agent acts for does not apply", () => {
  const { hn } = space(OWNER);
  putSetup(hn.db, AGENT, OWNER, true, ADMIN, hn.clock.t);
  assert.equal(hasSetup(hn.db, AGENT, OWNER, hn.clock.t), false);
});

// ---- 3. the ceiling ----------------------------------------------------------------------------------------------------------------------------------

test("the door reads the grant on every call: it holds while the giver holds the rights, and stops when they are moved down", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  let owner = true;
  const o = { db: hn.db, now: () => hn.clock.t, manages: (p: string) => p === OWNER && owner };
  assert.equal(setupGrantFor(o, outside()), true);
  owner = false;
  assert.equal(setupGrantFor(o, outside()), false, "the giver no longer manages the Space");
  assert.equal(setupGrantFor({ db: hn.db, now: () => hn.clock.t }, outside()), true, "with no way to ask, the person's own access is still checked when the call runs");
  assert.equal(setupGrantFor(o, { ...outside(), kind: "driver" } as McpCaller), false, "only an outside agent");
});

test("what raises a spend cap, a budget or the rules is never in the grant's scope", () => {
  const catalog = loadGenerated().catalog;
  for (const cap of [
    "engine.spend.caps.set",
    "engine.spend.resume_all",
    "engine.spend.raise_limit",
    "engine.policy.set",
    "gate.rules.set",
    "gate.rules.reset",
    "gate.keys.release",
    "hooks.allow_always",
    "hooks.allow_once",
    "vault.policy.set",
    "access.roles.delete",
    "access.policies.reset",
    "access.agents_can_call.set",
    "agents.update",
    "agents.create",
    "mcp.setup.set",
    "mcp.oauth.allow",
    "mcp.setup.note",
  ]) {
    for (const t of catalog.all.filter((x) => x.cap === cap)) assert.equal(setupCovers(t), false, `${cap} must not be in the setup scope`);
  }
});

test("no capability of this module is reachable through the grant, so an agent under it cannot give a grant, wider or not", () => {
  for (const t of loadGenerated().catalog.all.filter((x) => x.cap.startsWith("mcp."))) assert.equal(setupCovers(t), false, t.cap);
});

// ---- 4. an authority act under the grant is written down with the giver --------------------------------------------------------------------------

function noting(hn: Harness) {
  const sent: Array<{ cap: string; input: Record<string, unknown> }> = [];
  return {
    sent,
    o: {
      db: hn.db,
      now: () => hn.clock.t,
      system: async (cap: string, input: unknown) => {
        sent.push({ cap, input: input as Record<string, unknown> });
        return { noted: true };
      },
    },
  };
}
const toolOf = (cap: string): string => {
  const t = loadGenerated().catalog.all.find((x) => x.cap === cap);
  if (!t) throw new Error(`no tool for ${cap}`);
  return t.name;
};

test("an authority act that ran under the grant is logged with the giver named and filed for the giver's catch-up", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  const n = noting(hn);
  assert.equal(noteSetupUse(n.o, outside(), toolOf("access.groups.create"), "ok", "access.groups.create"), true);
  assert.deepEqual(hn.rows("SELECT agent_id, giver, cap, at FROM mcp_setup_log"), [
    { agent_id: AGENT, giver: OWNER, cap: "access.groups.create", at: hn.clock.t },
  ]);
  assert.deepEqual(n.sent, [{ cap: "mcp.setup.note", input: { agentId: AGENT, giver: OWNER, cap: "access.groups.create", did: "Added something", at: hn.clock.t } }]);
});

test("the note becomes the event the catch-up reads, and only the server may file it", async () => {
  const { hn } = space(OWNER);
  const input = { agentId: AGENT, giver: OWNER, cap: "access.groups.create", did: "Added something", at: hn.clock.t };
  const direct = { ...hn.ctx, depth: 0 };
  assert.equal(await refused(() => h["mcp.setup.note"]!(direct, input)), "permission.no_grant", "a person cannot file it");
  assert.equal(await refused(() => h["mcp.setup.note"]!({ ...hn.as({ kind: "agent", id: AGENT }, OWNER), depth: 0 }, input)), "permission.no_grant");
  assert.equal(hn.named("mcp.setup_used").length, 0);
  const system = { ...hn.ctx, principal: { kind: "service" as const, id: "svc_host" } };
  assert.deepEqual(await h["mcp.setup.note"]!(system, input), { noted: true });
  const ev = hn.named("mcp.setup_used")[0]!;
  assert.deepEqual(ev.payload, input);
  assert.deepEqual(eventErrors("mcp.setup_used", ev.payload), []);
  assert.deepEqual(contractErrors("mcp.setup.note", "in", input), []);
});

test("nothing is logged for a read, a refusal, an act outside the scope, or an agent with no grant", async () => {
  const { hn, as } = space(OWNER);
  const n = noting(hn);
  // no grant yet
  assert.equal(noteSetupUse(n.o, outside(), toolOf("access.groups.create"), "ok", "access.groups.create"), false);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  assert.equal(noteSetupUse(n.o, outside(), toolOf("access.groups.create"), "error", "access.groups.create"), false, "a refusal changed nothing");
  assert.equal(noteSetupUse(n.o, outside(), toolOf("access.groups.list"), "ok", "access.groups.list"), false, "a read changes nothing");
  assert.equal(noteSetupUse(n.o, outside(), toolOf("engine.spend.caps.set"), "ok", "engine.spend.caps.set"), false, "outside the scope it did not run under the grant");
  assert.equal(noteSetupUse(n.o, { ...outside(), kind: "driver" } as McpCaller, toolOf("access.groups.create"), "ok", "access.groups.create"), false);
  assert.equal(hn.rows("SELECT * FROM mcp_setup_log").length, 0);
  assert.equal(n.sent.length, 0);
});

// ---- 5. an ended grant falls back to the normal holds --------------------------------------------------------------------------------------------

test("once the grant has ended the door no longer says setupGrant, so the call is held like any agent's, and the act is not logged as a setup act", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  const n = noting(hn);
  const o = { ...n.o, manages: () => true };
  assert.equal(setupGrantFor(o, outside()), true);
  hn.advance(DAY);
  assert.equal(setupGrantFor(o, outside()), false, "the door tells the pipeline there is no grant (host/src/invoke.ts then holds it)");
  hn.advance(CALL_GRACE_MS + 1);
  assert.equal(noteSetupUse(o, outside(), toolOf("access.groups.create"), "ok", "access.groups.create"), false);
  assert.equal(n.sent.length, 0);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  assert.equal(setupGrantFor(o, outside()), true, "given again, it applies again");
});

test("a fresh Allow that leaves the grant off ends an earlier one; one that turns it on starts a day from the press", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  hn.advance(DAY + 1);
  putSetup(hn.db, AGENT, OWNER, false, OWNER, hn.clock.t);
  assert.equal(setupTerms(hn.db, AGENT, OWNER, hn.clock.t), null, "off, not ended");
  assert.equal(putSetup(hn.db, AGENT, OWNER, true, OWNER, hn.clock.t), hn.clock.t + DAY);
});

// ---- 6. every act the grant let through, whatever its gate act (review S-2), and a call that outlives the grant (S-3) ------------------------------------

test("an act is logged whatever its gate act: admit (roles.assign), connection change (company.connect), delete (channels.archive)", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  const n = noting(hn);
  for (const cap of ["access.roles.assign", "company.connect", "channels.archive"])
    assert.equal(noteSetupUse(n.o, outside(), toolOf(cap), "ok", cap), true, cap);
  assert.deepEqual(
    hn.rows("SELECT cap, giver FROM mcp_setup_log ORDER BY at, rowid").map((r) => ({ ...r })),
    [
      { cap: "access.roles.assign", giver: OWNER },
      { cap: "company.connect", giver: OWNER },
      { cap: "channels.archive", giver: OWNER },
    ],
  );
  assert.equal(n.sent.length, 3, "each one reaches the giver's catch-up");
});

test("a call that began under the grant and finishes just after its end is still filed; one that finishes long after is not", async () => {
  const { hn, as } = space(OWNER);
  await h["mcp.setup.set"]!(as(OWNER), { agentId: AGENT, setup: true });
  const n = noting(hn);
  hn.advance(DAY + 1000);
  assert.equal(noteSetupUse(n.o, outside(), toolOf("access.roles.assign"), "ok", "access.roles.assign"), true, "inside the grace");
  hn.advance(CALL_GRACE_MS);
  assert.equal(noteSetupUse(n.o, outside(), toolOf("access.roles.assign"), "ok", "access.roles.assign"), false, "past it");
});
