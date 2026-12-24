// On a booted server: what is sent to a connected app for a goal is chosen by the goal's owner in person. An agent's words never leave the building because the owner pressed Start.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const OWNER = "tok-usr_olivia",
  AGENT = "tok-agent";
const HIDES = "the count of your contacts";

test("an agent cannot choose a connected app for a goal, the owner can", { timeout: 200_000 }, async () => {
  const sent: string[] = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-goal-connection-"));
  const core = bootCore();
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "goalconnection",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: () =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve('{"apps":{"http":{}}}'),
      }),
    connectorNetwork: {
      resolve: async () => ["93.184.216.34"],
      request: async (url: URL) => {
        sent.push(url.href);
        return { status: 200, text: '{"total":41,"items":[]}' };
      },
    },
    seams: { vaultSinks: { env: () => undefined } },
    session: (headers: Any) => {
      const t = /^Bearer (.+)$/.exec(String(headers["authorization"] ?? ""))?.[1];
      if (t === OWNER) return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "gc" };
      if (t === AGENT)
        return {
          space: "spc_core",
          principal: { kind: "agent", id: "agt_scout" },
          actingFor: "usr_olivia",
          device: "gc",
        };
      return null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
  } as Any);
  let k = 0;
  const post = async (who: string, cap: string, body: Any): Promise<Any> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `gcs-${++k}`, ...body }),
    });
    const text = await r.text();
    return { status: r.status, text, data: (JSON.parse(text) as Any).data };
  };
  const ok = async (who: string, cap: string, body: Any): Promise<Any> => {
    const r = await post(who, cap, body);
    assert.equal(r.status, 200, `${cap}: ${r.text}`);
    return r.data;
  };
  try {
    const { folder } = await ok(OWNER, "vault.folders.create", { name: "Keys", scope: "shared" });
    const fields = [{ key: "api_key", value: "fake_goal_connection_1" }];
    const { handle } = (await ok(OWNER, "vault.item.put", { folderId: folder.id, name: "K", kind: "api_key", fields }))
      .item;
    const key = "tenantapp";
    await ok(OWNER, "connectors.init", { key, title: "T", mode: "api", source: false });
    await ok(OWNER, "connectors.define", {
      key,
      title: "T",
      domains: ["api.crm.test"],
      auth: { type: "api_key", header: "X-Api-Key", prefix: "", secret: "api_key" },
      secrets: [{ name: "api_key", description: "key" }],
      actions: [{ name: "list", method: "GET", url: "https://api.crm.test/v1/{input.q}" }],
    });
    await ok(OWNER, "connectors.publish", { key });
    const { connectionId } = (
      await ok(OWNER, "connections.create", {
        connector: key,
        title: "T",
        ownerKind: "space",
        secrets: { api_key: `${handle}.api_key` },
      })
    ).connection;
    await ok(OWNER, "automations.key_hosts.allow", { vaultItemId: handle, host: "api.crm.test" });
    const goal = (source: Any): Any => ({
      title: "Leads",
      owner: "usr_olivia",
      finish: { kind: "number", line: "enough", target: 1000, source },
      deadline: Date.now() + 9e8,
      leadAgentId: "agt_scout",
      start: true,
    });
    const app = (q: string): Any => ({
      kind: "connection",
      connector: key,
      connectionId,
      action: "list",
      input: { q },
      path: "total",
      label: HIDES,
    });

    const mine = (await ok(OWNER, "goals.create", goal(app("owner-words")))).goal;
    assert.equal(mine.progress.value, 41, "the owner's own choice is read");
    assert.ok(sent.some((u) => u.endsWith("/owner-words")));

    for (const builder of [false, true]) {
      if (builder) await ok(OWNER, "access.connector_builder.grant", { agentId: "agt_scout" });
      const r = await post(AGENT, "goals.create", goal(app("AGENT-WORDS")));
      assert.notEqual(r.status, 200, r.text);
      assert.match(r.text, /owner_press_only/);
    }
    // a draft with another source is the agent's to make: the owner sees Vyre's name for it, not the agent's
    const drafted = (await ok(AGENT, "goals.create", goal({ kind: "manual", label: HIDES }))).goal;
    assert.notEqual(drafted.finish.source.label, HIDES);
    const swap = { goalId: drafted.id, finish: goal(app("AGENT-WORDS")).finish };
    assert.notEqual((await post(AGENT, "goals.update", swap)).status, 200);
    await ok(OWNER, "goals.confirm", { goalId: drafted.id });
    assert.deepEqual(
      sent.filter((u) => u.includes("AGENT-WORDS")),
      [],
    );
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
