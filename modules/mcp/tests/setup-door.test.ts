// The setup grant at the two doors a person or an agent uses: the Allow press that can give it, and the MCP door that tells the pipeline "setupGrant" on each call. The pipeline (host/src/invoke.ts) holds a
// call that comes without it, so what these tests pin is that an ended grant, a taken-back grant and a giver who lost the rights all come without it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { ensure, loadGenerated } from "../projections.ts";
import { ACCESS_MS, beginAuthorize, challengeOf, registerClient } from "../oauth.ts";
import { CALL_GRACE_MS, SETUP_TTL_MS, hasSetup, noteSetupUse, setupGrantFor, setupTerms } from "../setup-grant.ts";
import { createMcpServer } from "../../../agent/src/mcp/index.ts";
import type { McpCaller } from "../../../agent/src/mcp/index.ts";
import type { Invoke } from "../../../host/src/invoke.ts";

type Res = Record<string, unknown>;
const h = handlers as unknown as Record<string, (ctx: unknown, input: Record<string, unknown>) => Promise<Res> | Res>;
const DAY = SETUP_TTL_MS;
const g = loadGenerated();
const ORIGIN = "https://acme.vyre.run";

/** A request waiting for its person's answer. `who` answers, and holds the manage right only when `manager`. */
function asked(who: string, manager: boolean) {
  const hn = harness({ principal: { kind: "person", id: who } });
  hn.allowOnly((a) => a.perm !== "access.manage" || manager);
  ensure(hn.db);
  const r = registerClient(hn.db, { client_name: "Simba", redirect_uris: ["http://127.0.0.1:1/cb"] }, hn.clock.t) as {
    client: { client_id: string };
  };
  const b = beginAuthorize(
    hn.db,
    {
      client_id: r.client.client_id,
      redirect_uri: "http://127.0.0.1:1/cb",
      response_type: "code",
      code_challenge: challengeOf("v".repeat(60)),
      code_challenge_method: "S256",
    },
    ORIGIN,
    hn.clock.t,
  );
  if (b.kind !== "page") throw new Error("no page");
  const ctx = { ...hn.ctx, call: async () => ({ agentId: "agt_out", name: "Simba" }) };
  return { hn, ctx, code: b.request.match };
}
const codeOf = (e: unknown): string => (e as { error?: { code?: string } }).error?.code ?? "?";
async function refused(f: () => unknown): Promise<string> {
  try {
    await f();
  } catch (e) {
    return codeOf(e);
  }
  return "none";
}

test("Allow with the grant: a member is refused and nothing is made; an owner or admin gets it for a day, with themselves as the giver", async () => {
  const m = asked("usr_mo", false);
  assert.equal(
    await refused(() => h["mcp.oauth.allow"]!(m.ctx, { code: m.code, setup: true })),
    "permission.role_lacks_permission",
  );
  assert.equal(m.hn.rows("SELECT * FROM mcp_setup_terms").length, 0, "no grant, no terms");
  assert.equal(m.hn.rows("SELECT * FROM mcp_oauth_grants").length, 0, "the request was left open");
  // a member may still allow the app without the grant
  const plain = await h["mcp.oauth.allow"]!(m.ctx, { code: m.code });
  assert.equal(plain.setup, false);
  assert.equal(plain.expiresAt, undefined);

  const a = asked("usr_ali", true);
  const r = await h["mcp.oauth.allow"]!(a.ctx, { code: a.code, setup: true });
  assert.equal(r.setup, true);
  assert.equal(r.expiresAt, a.hn.clock.t + DAY);
  assert.equal(setupTerms(a.hn.db, "agt_out", "usr_ali", a.hn.clock.t)?.giver, "usr_ali");
});

test("signing in again without the grant ends one that was given before, and the ended one is not left behind as a lapsed row", async () => {
  const a = asked("usr_ali", true);
  await h["mcp.oauth.allow"]!(a.ctx, { code: a.code, setup: true });
  a.hn.advance(DAY + 1);
  assert.equal(hasSetup(a.hn.db, "agt_out", "usr_ali", a.hn.clock.t), false);
  const again = beginAuthorize(
    a.hn.db,
    {
      client_id: (a.hn.rows("SELECT client_id FROM mcp_oauth_clients")[0] as { client_id: string }).client_id,
      redirect_uri: "http://127.0.0.1:1/cb",
      response_type: "code",
      code_challenge: challengeOf("v".repeat(60)),
      code_challenge_method: "S256",
    },
    ORIGIN,
    a.hn.clock.t,
  );
  if (again.kind !== "page") throw new Error("no page");
  await h["mcp.oauth.allow"]!(a.ctx, { code: again.request.match });
  assert.equal(setupTerms(a.hn.db, "agt_out", "usr_ali", a.hn.clock.t), null, "off, and not shown as ended");
  assert.ok(ACCESS_MS > 0);
});

// ---- the MCP door -----------------------------------------------------------------------------------------------------------------------------------

function door(hn: Harness, manages?: (p: string) => boolean) {
  const seen: Array<{ cap: string; setupGrant?: boolean | undefined }> = [];
  const spy: Invoke = async (cap, _input, seed) => {
    seen.push({ cap, setupGrant: seed.setupGrant });
    return { status: "ok", output: { ok: true }, traceId: "t" };
  };
  const caller: McpCaller = {
    kind: "outside",
    sessionId: "ses_out",
    space: "spc_mcptest",
    principal: { kind: "agent", id: "agt_out" },
    actingFor: "usr_ali",
    name: "Simba",
  };
  const o = { db: hn.db, now: () => hn.clock.t, manages };
  const server = createMcpServer({
    catalog: g.catalog,
    defaults: g.defaults,
    invoke: spy,
    open: async () => caller,
    setupGrant: (c) => setupGrantFor(o, c),
    onCall: (c, tool, outcome, detail) => void noteSetupUse(o, c, tool, outcome, detail?.cap),
  });
  const call = async (name: string): Promise<unknown> =>
    JSON.parse(
      (
        await server.handle({
          method: "POST",
          headers: { authorization: "Bearer out" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "use_tool", arguments: { name, arguments: { a: 1 } } },
          }),
        })
      ).body,
    ).result;
  return { seen, call };
}

test("at the MCP door the grant reaches the pipeline while it stands, and not after it ended, was taken back, or its giver lost the rights", async () => {
  const a = asked("usr_ali", true);
  await h["mcp.oauth.allow"]!(a.ctx, { code: a.code, setup: true });
  let manager = true;
  const d = door(a.hn, (p) => p === "usr_ali" && manager);
  await d.call("members_sso_set");
  assert.equal(d.seen.at(-1)?.setupGrant, true, "under the grant");
  manager = false;
  await d.call("members_sso_set");
  assert.equal(d.seen.at(-1)?.setupGrant, undefined, "the giver was moved down: held");
  manager = true;
  a.hn.advance(DAY - 1);
  await d.call("members_sso_set");
  assert.equal(d.seen.at(-1)?.setupGrant, true, "the last millisecond");
  a.hn.advance(1);
  await d.call("members_sso_set");
  assert.equal(d.seen.at(-1)?.setupGrant, undefined, "ended: held like any agent");
  await h["mcp.setup.set"]!({ ...a.hn.ctx, authorize: () => ({ effect: "allow" as const }) }, { agentId: "agt_out", setup: true });
  await d.call("members_sso_set");
  assert.equal(d.seen.at(-1)?.setupGrant, true, "renewed by its giver");
  await h["mcp.setup.set"]!({ ...a.hn.ctx, authorize: () => ({ effect: "allow" as const }) }, { agentId: "agt_out", setup: false });
  await d.call("members_sso_set");
  assert.equal(d.seen.at(-1)?.setupGrant, undefined, "taken back");
});

test("an authority act through the MCP door under the grant leaves a line naming the giver; the same act after the grant ended leaves none", async () => {
  const a = asked("usr_ali", true);
  await h["mcp.oauth.allow"]!(a.ctx, { code: a.code, setup: true });
  const d = door(a.hn);
  await d.call("access_groups_create");
  assert.deepEqual(
    a.hn.rows("SELECT agent_id, giver, cap FROM mcp_setup_log"),
    [{ agent_id: "agt_out", giver: "usr_ali", cap: "access.groups.create" }],
  );
  await d.call("members_sso_list");
  assert.equal(a.hn.rows("SELECT * FROM mcp_setup_log").length, 1, "a read adds nothing");
  a.hn.advance(DAY + CALL_GRACE_MS + 1);
  await d.call("access_groups_create");
  assert.equal(a.hn.rows("SELECT * FROM mcp_setup_log").length, 1, "ended: no setup line");
});
