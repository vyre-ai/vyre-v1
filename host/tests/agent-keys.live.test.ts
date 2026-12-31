// The keys an agent may use, on a real start (kernel/src/authorize/index.ts onlyGivenKeys, daemon/agent-keys.ts). An agent uses the shared keys it was given and no other; a connected app still works for it
// without giving it the app's key; and the first start of this build gives an agent of before the key it really used, once.
import { until } from "./automations-http-rig.ts";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon, DaemonOptions } from "../src/daemon/daemon.ts";

const OWNER = "tok-owner";
const AGENT = "tok-agent";
/** The same agent while it works for somebody else. */
const FOR_NOAH = "tok-agent-noah";
const SECRET = "fake_agent_keys_71";

test("an agent uses the keys it was given, a connected app works without giving its key, and an earlier Space keeps what its agents used", async () => {
  const sent: { host: string; key: boolean }[] = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-keys-"));
  const core = bootCore();
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const boot = (): Promise<Daemon> =>
    startDaemon({
      config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
      platform: fakePlatform({
        os: "linux",
        hostname: "agent-keys",
        free: 80e9,
        commands: {
          [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
          "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
          "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
        },
      }),
      fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') }),
      connectorNetwork: {
        resolve: async () => ["93.184.216.34"],
        request: async (url: URL, o: { headers: Record<string, string> }) => {
          sent.push({ host: url.hostname, key: Object.values(o.headers).some((v) => v.includes(SECRET)) });
          return { status: 200, text: '{"items":[]}' };
        },
      },
      seams: { vaultSinks: { env: () => undefined } },
      session: (h) => {
        const t = /^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1];
        if (t === OWNER) return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "agent-keys" };
        if (t === AGENT)
          return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_olivia", device: "agent-keys" };
        if (t === FOR_NOAH)
          return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_noah", device: "agent-keys" };
        return null;
      },
      intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
    } as DaemonOptions);
  let d = await boot();
  let n = 0;
  const post = async (who: string, cap: string, body: Record<string, unknown>) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `ak-${++n}`, ...body }),
      signal: AbortSignal.timeout(8_000),
    });
    const text = await r.text();
    return { status: r.status, text, data: ((JSON.parse(text) as { data?: Record<string, unknown> }).data ?? {}) as Record<string, unknown> };
  };
  const ok = async (who: string, cap: string, body: Record<string, unknown>) => {
    const r = await post(who, cap, body);
    assert.equal(r.status, 200, `${cap}: ${r.text}`);
    return r.data;
  };
  const uses = async (item: string, who = AGENT): Promise<boolean> => {
    const r = await post(who, "vault.use", { item, purpose: "a check" });
    assert.ok(!r.text.includes(SECRET), "no answer carries the key itself");
    if (r.status !== 200) assert.ok(r.status === 403 || r.status === 404, r.text); // 404: for somebody else's turns the key is not even there
    return r.status === 200;
  };
  try {
    const folder = String(((await ok(OWNER, "vault.folders.create", { name: "Keys", scope: "shared" }))["folder"] as { id: string }).id);
    const put = async (name: string) =>
      (await ok(OWNER, "vault.item.put", { folderId: folder, name, kind: "api_key", fields: [{ key: "api_key", value: SECRET }] }))["item"] as { id: string; handle: string };
    const used = await put("Usedkey"), beside = await put("Besidekey"), ofApp = await put("Appkey");
    const share = { resource: { type: "vault_item", id: used.id }, subject: { kind: "agent", id: "agt_scout" } };

    // what every agent is born with: Edit on the whole company. It opened every shared key until now
    await ok(OWNER, "access.share", { resource: { type: "space", id: "spc_core" }, subject: share.subject, level: "edit" });

    // a shared key is not the agent's until somebody gives it
    assert.equal(await uses(used.id), false, "a shared key nobody gave it");
    await ok(OWNER, "vault.share", { ...share, level: "use" });
    assert.equal(await uses(used.id), true, "the key it was given");
    assert.equal(await uses(beside.id), false, "the key beside it");

    // a key a person types because the agent asked is that agent's for that person's turns only, also after it moves to a shared folder, where nothing else keeps it from the others
    const unlocked = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${OWNER}` }, body: JSON.stringify({ key: Buffer.alloc(32, 7).toString("base64") }) });
    assert.equal(unlocked.status, 204, "her Vault key is on the server");
    const asked = await ok(AGENT, "vault.request", { name: "Typedkey", fields: ["api_key"], reason: "needed" });
    await ok(OWNER, "vault.requests.fulfil", { requestId: (asked["request"] as { id: string }).id, fields: [{ key: "api_key", value: SECRET }] });
    const typed = ((await ok(OWNER, "vault.items.list", {}))["items"] as { id: string; name: string }[]).find((i) => i.name.startsWith("Typedkey"))!;
    assert.equal(await uses(typed.id), true, "for the person who typed it");
    assert.equal(await uses(typed.id, FOR_NOAH), false, "not while it works for somebody else");
    // moved to a shared folder it is a shared key like any other: the grant made for those turns does not travel with it
    await ok(OWNER, "vault.item.move", { itemId: typed.id, folderId: folder });
    assert.equal(await uses(typed.id), false, "moved: given again or not at all");
    assert.equal(await uses(typed.id, FOR_NOAH), false, "moved: nor for somebody else");

    // an app a person connected works for the agent, and the agent still does not have the app's key
    const def = {
      key: "goodapp",
      title: "Good app",
      domains: ["api.good.example"],
      auth: { type: "api_key", header: "X-Api-Key", prefix: "", secret: "api_key" },
      secrets: [{ name: "api_key", description: "key" }],
      actions: [{ name: "list", method: "GET", url: "https://api.good.example/v1/items" }],
    };
    await ok(OWNER, "access.connector_builder.grant", { agentId: "agt_scout" }); // running a connector by hand asks for it
    await ok(OWNER, "connectors.init", { key: "goodapp", title: "Good app", mode: "api", source: false });
    await ok(OWNER, "connectors.define", def);
    await ok(OWNER, "connectors.publish", { key: "goodapp" });
    const made = await ok(OWNER, "connections.create", { connector: "goodapp", title: "Good", ownerKind: "space", secrets: { api_key: `${ofApp.handle}.api_key` } });
    const connectionId = (made["connection"] as { connectionId: string }).connectionId;
    const run = await post(AGENT, "connectors.run", { key: "goodapp", action: "list", connectionId, input: {} });
    assert.equal(run.data["status"], "held", "a call to an outside app waits for a person");
    await ok(OWNER, "tasks.act", { taskId: String(run.data["taskId"]), action: "approve" });
    await until("the approved call", 5_000, async () => (sent.length > 0 ? true : undefined));
    assert.deepEqual(sent, [{ host: "api.good.example", key: true }], "the app was called with its key");
    assert.equal(await uses(ofApp.id), false, "the app's key itself stays closed to the agent");
    const calls = sent.length;
    const closed = async (cap: string, body: Record<string, unknown>) => {
      const r = await post(AGENT, cap, body);
      assert.equal(r.status, 403, `${cap} is refused, not asked: ${r.text}`);
    };
    await closed("connections.create", { connector: "goodapp", title: "Mine", ownerKind: "space", secrets: { api_key: `${beside.handle}.api_key` } });
    await closed("connections.set_secret", { connectionId, slot: "api_key", handle: `${beside.handle}.api_key` });
    await closed("sync_specs.sample", { auth: { vaultHandle: beside.handle, style: "header", header: "X-Api-Key" }, domain: "api.good.example", path: "/v1/items" });
    assert.equal(sent.length, calls, "nothing went out with a key it was not given");

    // the first start of this build on a Space of before: the agent worked with one key and nobody had given it by name
    const asBefore = async () => {
      await d.stop();
      const db = new DatabaseSync(d.paths.modules);
      assert.equal(db.prepare(`DELETE FROM host_passes WHERE "key" = 'agent-keys'`).run().changes, 1, "the step had run");
      db.close();
      d = await boot();
    };
    await ok(OWNER, "vault.unshare", share);
    assert.equal(await uses(used.id), false, "taken away");
    await asBefore();
    assert.equal(await uses(used.id), true, "it keeps the key it worked with");
    assert.equal(await uses(beside.id), false, "and gains no other");
    assert.equal(await uses(ofApp.id), false, "nor the key of the app");

    // a person takes it away after that: it stays away, also when the step runs again
    await ok(OWNER, "vault.unshare", share);
    assert.equal(await uses(used.id), false, "taken away again");
    await asBefore();
    assert.equal(await uses(used.id), false, "a repeat brings nothing back");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
