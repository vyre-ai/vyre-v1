// When a shared key was last used is company spending information: an admin and an admin's agent see it, a member and a member's agent do not.
// The rule is modules/vault/last-used.ts; this holds it on a booted server, where the role comes from the real Space.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { DaemonOptions } from "../src/daemon/daemon.ts";
import type { SeamFetch } from "../src/seams/ports.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const OWNER = "tok-usr_olivia";
const MEMBER = "tok-usr_noah";
const SECRET = "fake_notely_who_42";
const WHO: Record<string, { kind: "person" | "agent"; id: string; actingFor?: string }> = {
  [OWNER]: { kind: "person", id: "usr_olivia" },
  [MEMBER]: { kind: "person", id: "usr_noah" },
  "tok-agent-olivia": { kind: "agent", id: "agt_scout", actingFor: "usr_olivia" },
  "tok-agent-noah": { kind: "agent", id: "agt_scout", actingFor: "usr_noah" },
};

function seededDir(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-last-used-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

test("only an admin, and an agent working for one, is told when a shared key was last used", async () => {
  const seamFetch: SeamFetch = async () => ({ status: 200, text: async () => "{}", arrayBuffer: async () => new ArrayBuffer(0) });
  const dir = seededDir();
  let localToken = "";
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "last-used",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    seams: {
      vaultSinks: { env: () => undefined },
      fetch: seamFetch,
      drivers: {
        setDocumentNetwork: () => ({
          lookup: async () => ["93.184.216.34"],
          fetch: async () => {
            throw new Error("not used");
          },
        }),
      },
    },
    session: (h) => {
      const t = /^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1] ?? "";
      const who = WHO[t] ?? (localToken !== "" && t === localToken ? WHO[OWNER] : undefined);
      if (!who) return null;
      const { actingFor, ...principal } = who;
      return { space: "spc_core", principal, device: "last-used", ...(actingFor ? { actingFor } : {}) };
    },
    intervals: {
      fast: 3_600_000,
      slow: 3_600_000,
      encryption: 3_600_000,
      commands: 3_600_000,
      hooks: 3_600_000,
      tick: 200,
    },
  } satisfies DaemonOptions);
  localToken = d.token ?? "";
  const post = async (who: string, route: string, body: Record<string, unknown>) => {
    const r = await fetch(`${d.url}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `${route}-${Math.random()}`, ...body }),
      signal: AbortSignal.timeout(8_000),
    });
    const text = await r.text();
    // a route may answer with plain words, which hold no data
    const json = (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, unknown>;
    return { status: r.status, data: (json["data"] as Record<string, unknown> | undefined) ?? {}, json, text };
  };
  try {
    const made = await post(OWNER, "/v1/vault/folders/create", { name: "Keys", scope: "shared" });
    const folderId = String((made.data["folder"] as { id?: string }).id);
    const put = await post(OWNER, "/v1/vault/item/put", {
      folderId,
      name: "Notely",
      kind: "api_key",
      fields: [
        { key: "api_key", value: SECRET },
        { key: "url", value: "https://api.notely.example", secret: false },
      ],
    });
    assert.equal(put.status, 200, put.text);
    const item = String((put.data["item"] as { id?: string }).id);
    const read = await post(OWNER, "/v1/automations/try_read", {
      method: "GET",
      path: "/v1/ping",
      domains: ["api.notely.example"],
      vaultItemId: `${item}.api_key`,
    });
    assert.equal(read.status, 200, read.text);
    const seen = async (who: string) => {
      const r = await post(who, "/v1/vault/items/list", {});
      assert.equal(r.status, 200, `${who} ${r.text}`);
      const row = ((r.data["items"] ?? []) as Array<Record<string, unknown>>).find((i) => i["id"] === item);
      return { listed: row !== undefined, lastUsed: row?.["lastUsedAt"] !== undefined };
    };
    // with "edit" on the key, a member's ways to the list of events and the history are open: the times must still not be in them
    const shared = await post(OWNER, "/v1/vault/share", { resource: { type: "vault_item", id: item }, subject: { kind: "person", id: "usr_noah" }, level: "edit" });
    assert.equal(shared.status, 200, shared.text);
    // an agent only reaches the keys it was given, so the same agent gets this one; whom it works for then decides about the times
    const given = await post(OWNER, "/v1/vault/share", { resource: { type: "vault_item", id: item }, subject: { kind: "agent", id: "agt_scout" }, level: "edit" });
    assert.equal(given.status, 200, given.text);
    const used = await post(OWNER, "/v1/vault/use", { item, purpose: "a nightly run" });
    assert.equal(used.status, 200, used.text);
    const told = async (who: string) => {
      const out: number[] = [];
      for (const [route, body] of [
        ["/v1/events/list", { types: ["vault.used"] }],
        ["/v1/events/list", { subject: { type: "vault_item", id: item } }],
        ["/v1/events/since", { after: 0, types: ["vault.used"] }],
      ] as const) {
        const r = await post(who, route, body);
        assert.equal(r.status, 200, `${who} ${route} ${r.text}`);
        out.push(((r.data["events"] ?? []) as Array<{ type: string }>).filter((e) => e.type === "vault.used").length);
      }
      const h = await post(who, "/v1/vault/item/history", { itemId: item });
      assert.equal(h.status, 200, `${who} history ${h.text}`);
      out.push(((h.data["entries"] ?? []) as Array<{ action: string }>).filter((e) => e.action === "used").length);
      return out;
    };
    for (const who of [OWNER, "tok-agent-olivia"]) for (const n of await told(who)) assert.ok(n > 0, `${who} is told`);
    for (const who of [MEMBER, "tok-agent-noah"]) assert.deepEqual(await told(who), [0, 0, 0, 0], `${who} is not told`);

    const got: Record<string, unknown> = {};
    for (const who of Object.keys(WHO)) got[who] = await seen(who);
    console.log("WHO", JSON.stringify(got));
    assert.deepEqual(got[OWNER], { listed: true, lastUsed: true });
    assert.deepEqual(got["tok-agent-olivia"], { listed: true, lastUsed: true });
    assert.equal((got[MEMBER] as { lastUsed: boolean }).lastUsed, false);
    assert.equal((got["tok-agent-noah"] as { lastUsed: boolean }).lastUsed, false);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
