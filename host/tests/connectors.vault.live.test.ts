// Real HTTP capability/Vault pipeline. Provider DNS/transport and the owner's wrap key are disposable ports; no provider account is contacted.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import type { NewEvent } from "../../kernel/src/log/types.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { fakePlatform } from "../src/platform/index.ts";
test("live connector fills only authorized selected slots and scrubs values; delegation and personal account boundaries remain enforced", async () => {
  const core = bootCore(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-connectors-vault-"));
  const seed: NewEvent[] = [];
  seed.push({
    id: "evt_cv_role",
    type: "role.defined",
    sv: 1,
    trace_id: "1".repeat(32),
    actor: "usr_olivia",
    vis: "space",
    payload: {
      id: "rol_cv",
      name: "Connector fixture",
      clearance: 0,
      perms: ["connectors.manage"],
      assignableToAgents: true,
    },
  });
  seed.push({
    id: "evt_cv_strongrole",
    type: "role.defined",
    sv: 1,
    trace_id: "1".repeat(32),
    actor: "usr_olivia",
    vis: "space",
    payload: {
      id: "rol_cvstrong",
      name: "Strong connector fixture",
      clearance: 3,
      perms: ["connectors.manage"],
      assignableToAgents: true,
    },
  });
  for (const [id, kind] of [
    ["usr_cvlimited", "person"],
    ["agt_cvweak", "agent"],
  ] as const)
    seed.push(
      {
        id: `evt_cv_${id}`,
        type: "principal.created",
        sv: 1,
        trace_id: "1".repeat(32),
        actor: "usr_olivia",
        vis: "space",
        payload: { id, kind, status: "active", name: "Connector fixture" },
      },
      {
        id: `evt_cv_role_${id}`,
        type: "principal.role_set",
        sv: 1,
        trace_id: "1".repeat(32),
        actor: "usr_olivia",
        vis: "space",
        payload: { holder: id, role: "rol_cv" },
      },
      {
        id: `evt_cv_grant_${id}`,
        type: "grant.created",
        sv: 1,
        trace_id: "1".repeat(32),
        actor: "usr_olivia",
        vis: "space",
        payload: {
          id: `gr_cv_${id}`,
          subject_kind: "actor",
          subject_id: id,
          resource_type: "connector",
          resource_id: "fixture_api",
          level: "manage",
        },
      },
      // an agent reaches the Space only through its own Space grant, never through a role's (b5cec962a, "an agent reaches the whole Space only through its own Space grant"), and a Space
      // connection is seen only by one who may view the Space (canViewSpace in modules/connectors/impl.ts): each agent is given the Space at View, so the weak one still sees the connection and
      // is still held back by its clearance from the restricted key (state "down" below)
      {
        id: `evt_cv_spacegrant_${id}`,
        type: "grant.created",
        sv: 1,
        trace_id: "1".repeat(32),
        actor: "usr_olivia",
        vis: "space",
        payload: {
          id: `gr_cvsp_${id}`,
          subject_kind: "actor",
          subject_id: id,
          resource_type: "space",
          resource_id: CORE_SPACE,
          level: "view",
        },
      },
    );
  assert.ok(core.store.appendBatch(seed).every((row) => row.ok));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const secret = `fixture-${crypto.randomUUID()}`,
    mineSecret = `fixture-mine-${crypto.randomUUID()}`;
  let sent = 0,
    globalReads = 0,
    strongAgent = "",
    mode = "echo";
  let pauseDuringDNS: () => Promise<void> = async () => undefined;
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--address", "https://configured.fixture.test"], {}, "1.2.3"),
    platform: fakePlatform(),
    vault: {
      secret: async () => {
        globalReads++;
        return secret;
      },
      signRs256: async () => "",
    },
    connectorNetwork: {
      resolve: async () => {
        if (mode === "pause") {
          mode = "echo";
          await pauseDuringDNS();
        }
        return ["203.0.113.9"];
      },
      request: async (_url, options) => {
        sent++;
        assert.ok([secret, mineSecret].includes(options.headers["X-Fixture-Key"]!));
        if (mode === "error") throw new Error(secret);
        return { status: 200, text: JSON.stringify({ echo: options.headers["X-Fixture-Key"] }) };
      },
    },
    seams: {
      drivers: {
        setVaultKeyPort: () => ({
          personKey: async (person: string) => (person === "usr_olivia" ? Buffer.alloc(32, 7) : null),
        }),
      },
    },
    session: (headers) => {
      const token = String(headers.authorization ?? "").replace(/^Bearer /, "");
      const agent = token.startsWith("weak") || token.startsWith("strong");
      return {
        space: CORE_SPACE,
        principal: {
          kind: agent ? "agent" : "person",
          id: agent
            ? token.startsWith("weak")
              ? "agt_cvweak"
              : strongAgent
            : token === "owner"
              ? "usr_olivia"
              : "usr_cvlimited",
        },
        ...(agent ? { actingFor: token.endsWith("limited") ? "usr_cvlimited" : "usr_olivia" } : {}),
        device: "fixture",
      };
    },
    intervals: { fast: 3600000, slow: 3600000, encryption: 3600000, commands: 3600000, hooks: 3600000 },
  });
  const call = async (token: string, cap: string, input: object) => {
    const response = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return { status: response.status, body: (await response.json()) as { data?: any; error?: any } };
  };
  try {
    const made = await call("owner", "connectors.init", {
      key: "fixture_api",
      title: "Fixture API",
      mode: "api",
      idempotencyKey: "cv-init",
    });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const definition = {
      key: "fixture_api",
      title: "Fixture API",
      mode: "api",
      scope: "space",
      version: "1.0.0",
      auth: { type: "api_key", secret: "Fixture_Key", header: "X-Fixture-Key" },
      domains: ["api.fixture.test"],
      secrets: [{ name: "Fixture_Key", description: "Fixture key" }],
      actions: [{ name: "ping", url: "https://api.fixture.test/ping" }],
      health: "ping",
      tests: [],
    };
    // Only authored connector definition/state is fixture seeded. All account, Vault, permission and execution operations below use HTTP.
    const store = new DatabaseSync(path.join(dir, "space.db"));
    store
      .prepare("UPDATE cn_connectors SET def=?,state='live',version='1.0.0' WHERE key=?")
      .run(JSON.stringify(definition), "fixture_api");
    store.close();
    const folder = await call("owner", "vault.folders.create", {
      name: "Connector shared fixture",
      scope: "shared",
      idempotencyKey: "cv-folder",
    });
    assert.equal(folder.status, 200, JSON.stringify(folder.body));
    const item = await call("owner", "vault.item.put", {
      folderId: folder.body.data.folder.id,
      name: "Fixture Key",
      kind: "api_key",
      fields: [{ key: "key", value: secret, secret: true }],
      idempotencyKey: "cv-key",
    });
    assert.equal(item.status, 200, JSON.stringify(item.body));
    const handle = item.body.data.item.handle,
      itemId = item.body.data.item.id;
    const label = await call("owner", "access.labels.set", {
      resource: { type: "vault_item", id: itemId },
      label: "restricted",
    });
    assert.equal(label.status, 200, JSON.stringify(label.body));
    const connected = await call("owner", "connections.create", {
      connector: "fixture_api",
      title: "Fixture Space account",
      ownerKind: "space",
      secrets: { Fixture_Key: handle },
      idempotencyKey: "cv-connection",
    });
    assert.equal(connected.status, 200, JSON.stringify(connected.body));
    const connectionId = connected.body.data.connection.connectionId;
    pauseDuringDNS = async () => {
      const paused = await call("owner", "connections.pause", { connectionId });
      assert.equal(paused.status, 200, JSON.stringify(paused.body));
    };
    const run = () => ({
      key: "fixture_api",
      action: "ping",
      connectionId,
      input: {},
      idempotencyKey: crypto.randomUUID(),
    });
    const output = await call("owner", "connectors.run", run());
    assert.equal(output.status, 200, JSON.stringify(output.body));
    assert.equal(output.body.data.output.echo, "***");
    assert.equal(sent, 1);
    assert.ok(!JSON.stringify(output.body).includes(secret));
    const limited = await call("limited", "connectors.run", run());
    assert.equal(limited.status, 404, JSON.stringify(limited.body));
    assert.equal(limited.body.error.code, "permission.not_found", JSON.stringify(limited.body));
    assert.equal(limited.body.error.details.reason, "no_such_item", JSON.stringify(limited.body));
    // the key the limited person may not use answers exactly as a name that holds nothing (words with the name swapped, code, reason)
    const shape = (r: Awaited<ReturnType<typeof call>>, name: string) =>
      JSON.stringify({
        status: r.status,
        code: r.body?.error?.code,
        reason: r.body?.error?.details?.reason,
        message: String(r.body?.error?.message ?? "").replaceAll(name, "<name>"),
      });
    const hiddenUse = await call("limited", "vault.use", { item: handle }),
      noneUse = await call("limited", "vault.use", { item: "#No_Such_Key_Anywhere" });
    assert.equal(shape(hiddenUse, handle), shape(noneUse, "#No_Such_Key_Anywhere"), "hidden equals missing");
    assert.equal(hiddenUse.status, 404);
    assert.ok(!JSON.stringify(hiddenUse.body).includes(secret));
    assert.equal(sent, 1);
    assert.ok(!JSON.stringify(limited.body).includes(secret));
    const weak = await call("weak-owner", "connections.test", { connectionId });
    assert.equal(weak.status, 200, JSON.stringify(weak.body));
    assert.equal(weak.body.data.state, "down");
    assert.equal(sent, 1);
    // a real agent: nothing can be shared with one that was never made
    const agent = await call("owner", "agents.create", {
      name: "Strong connector fixture",
      sharing: "everyone",
      idempotencyKey: "cv-agent",
    });
    assert.equal(agent.status, 200, JSON.stringify(agent.body));
    strongAgent = agent.body.data.agent.agentId;
    const role = await call("owner", "access.roles.assign", {
      subject: { kind: "agent", id: strongAgent },
      roleId: "rol_cvstrong",
    });
    assert.equal(role.status, 200, JSON.stringify(role.body));
    for (const [type, id, level] of [
      ["connector", "fixture_api", "manage"],
      ["space", CORE_SPACE, "view"],
    ]) {
      const given = await call("owner", "access.share", {
        resource: { type, id },
        subject: { kind: "agent", id: strongAgent },
        level,
        idempotencyKey: `cv-agent-${type}`,
      });
      assert.equal(given.status, 200, JSON.stringify(given.body));
    }
    const shared = await call("owner", "access.share", {
      resource: { type: "vault_item", id: itemId },
      subject: { kind: "agent", id: strongAgent },
      level: "use",
      idempotencyKey: "cv-share-agent",
    });
    assert.equal(shared.status, 200, JSON.stringify(shared.body));
    const delegated = await call("strong-limited", "connections.test", { connectionId });
    assert.equal(delegated.status, 200, JSON.stringify(delegated.body));
    assert.equal(delegated.body.data.state, "down");
    assert.equal(sent, 1, "agent authority cannot override the delegated person");
    const legal = await call("strong-owner", "connections.test", { connectionId });
    assert.equal(legal.status, 200, JSON.stringify(legal.body));
    assert.equal(legal.body.data.state, "healthy");
    assert.equal(sent, 2);
    mode = "pause";
    const pauseCount = sent;
    const stopped = await call("owner", "connectors.run", run());
    assert.equal(stopped.status, 422, JSON.stringify(stopped.body));
    assert.equal(stopped.body.error.code, "validation.precondition_failed");
    assert.equal(sent, pauseCount, "a pause while DNS waits stops the credential send");
    assert.equal((await call("owner", "connections.resume", { connectionId })).status, 200);
    mode = "error";
    const failed = await call("owner", "connectors.run", run());
    assert.equal(failed.status, 502, JSON.stringify(failed.body));
    assert.ok(!JSON.stringify(failed.body).includes(secret));
    mode = "echo";
    definition.scope = "person";
    const changed = new DatabaseSync(path.join(dir, "space.db"));
    changed.prepare("UPDATE cn_connectors SET def=? WHERE key=?").run(JSON.stringify(definition), "fixture_api");
    changed.close();
    const ownAccount = await call("owner", "connections.create", {
      connector: "fixture_api",
      title: "Owner private account",
      ownerKind: "person",
      secrets: { Fixture_Key: handle },
      idempotencyKey: "cv-person",
    });
    assert.equal(ownAccount.status, 200, JSON.stringify(ownAccount.body));
    assert.equal(
      (await call("limited", "connections.get", { connectionId: ownAccount.body.data.connection.connectionId })).status,
      404,
    );
    const mineFolder = await call("owner", "vault.folders.create", {
      name: "Connector Mine fixture",
      scope: "mine",
      idempotencyKey: "cv-mine-folder",
    });
    assert.equal(mineFolder.status, 200, JSON.stringify(mineFolder.body));
    const mine = await call("owner", "vault.item.put", {
      folderId: mineFolder.body.data.folder.id,
      name: "Owner Private Key",
      kind: "api_key",
      fields: [{ key: "key", value: mineSecret, secret: true }],
      idempotencyKey: "cv-mine-key",
    });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    // someone else's key is refused when the connection is made (lib/vault-check.ts, vault audit Broken 17), not only when it is filled: nothing is kept and nothing is sent
    const before = sent;
    const deputy = await call("limited", "connections.create", {
      connector: "fixture_api",
      title: "Limited own account",
      ownerKind: "person",
      secrets: { Fixture_Key: mine.body.data.item.handle },
      idempotencyKey: "cv-deputy",
    });
    assert.equal(deputy.status, 403, JSON.stringify(deputy.body));
    assert.equal(deputy.body.error.code, "permission.no_grant");
    assert.equal(sent, before);
    assert.ok(!JSON.stringify(deputy.body).includes(mineSecret));
    const oauthMade = await call("owner", "connectors.init", {
      key: "fixture_oauth",
      title: "Fixture OAuth",
      mode: "oauth_app",
      idempotencyKey: "cv-oauth-init",
    });
    assert.equal(oauthMade.status, 200);
    const oauthDef = {
      ...definition,
      key: "fixture_oauth",
      mode: "oauth_app",
      auth: {
        type: "oauth2",
        secret: "App_Token",
        clientId: "fixture-client",
        authUrl: "https://api.fixture.test/authorize",
        tokenUrl: "https://api.fixture.test/token",
      },
      secrets: [{ name: "App_Token", description: "Fixture token" }],
    };
    const oauthStore = new DatabaseSync(path.join(dir, "space.db"));
    oauthStore
      .prepare("UPDATE cn_connectors SET def=?,state='live' WHERE key=?")
      .run(JSON.stringify(oauthDef), "fixture_oauth");
    oauthStore.close();
    const started = await call("owner", "connections.create", {
      connector: "fixture_oauth",
      title: "Fixture pending OAuth",
      ownerKind: "person",
      idempotencyKey: "cv-oauth-start",
    });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(
      new URL(started.body.data.authUrl).searchParams.get("redirect_uri"),
      "https://configured.fixture.test/oauth/callback",
    );
    assert.equal(started.body.data.connection.state, "pending");
    assert.equal(
      (await fetch(`${d.url}/oauth/callback?state=fixture&code=fixture`)).status,
      404,
      "generic OAuth callback is an explicit remaining protocol gap",
    );
    d.sink.flush();
    const logs = JSON.stringify(d.sink.db.prepare("SELECT msg,attrs FROM logs").all());
    assert.ok(!logs.includes(secret));
    assert.ok(!logs.includes(mineSecret));
    assert.equal(globalReads, 0, "the unrestricted Vault port is never used");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
