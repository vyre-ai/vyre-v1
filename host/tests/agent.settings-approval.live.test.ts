// A person approves a held agents.update for an agent: the write to agent.toml that call makes goes through, because ctx.approvedBy is carried down to it (guardPolicyName in modules/files).
// Without the approval the same change is held, and an agent that writes agent.toml directly is held at the door, then refused at the write if nothing releases it.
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
import type { Daemon } from "../src/daemon/daemon.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
const NOAH = "tok-usr_noah";
const AGENT = "tok-agent";

function seededDir(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-settings-approval-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}
const boot = (dir: string): Promise<Daemon> =>
  startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "settings-approval",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    session: (h) => {
      const t = /^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1];
      if (t === NOAH) return { space: "spc_core", principal: { kind: "person", id: "usr_noah" }, device: "settings-approval" };
      if (t === AGENT) return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_noah" };
      return null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
  });

const call = async (d: Daemon, p: string, body: unknown, token: string): Promise<{ status: number; data: Record<string, unknown>; error?: { code: string } }> => {
  const r = await fetch(`${d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  const j = JSON.parse(await r.text()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: r.status, data: j.data ?? {}, ...(j.error ? { error: j.error } : {}) };
};
async function until<T>(what: string, ms: number, look: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await look();
    if (v !== undefined) return v;
    assert.ok(Date.now() < end, `gave up waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

test("an agent's agents.update on itself is held; the person's yes lets the write to agent.toml through, end to end", async () => {
  const d = await boot(seededDir());
  try {
    const tomlOf = (): string => String((d.db!.all("SELECT tomlText FROM agents_agent WHERE id = 'agt_scout'")[0] as { tomlText?: string }).tomlText);
    const before = tomlOf();
    assert.ok(!before.includes("Scout Prime"), "the name is not that one yet");

    const asked = await call(d, "/v1/agents/update", { agentId: "agt_scout", patch: { name: "Scout Prime" }, idempotencyKey: "u1" }, AGENT);
    assert.equal(asked.status, 202, "held for a person");
    assert.equal(asked.data["status"], "held");
    assert.equal(tomlOf(), before, "nothing changed while it waits");

    const approved = await call(d, "/v1/tasks/act", { taskId: asked.data["taskId"], action: "approve" }, NOAH);
    assert.equal(approved.status, 200, JSON.stringify(approved));
    await until("agent.toml to carry the approved name", 15_000, () => (tomlOf().includes("Scout Prime") ? true : undefined));
    // one approval card, not two: the nested save of agent.toml under the released call asks nobody again
    const open = await call(d, "/v1/gate/holds/list", { states: ["held"] }, NOAH);
    assert.deepEqual(open.data["holds"], [], "nothing is waiting for a second yes");
    const all = await call(d, "/v1/gate/holds/list", {}, NOAH);
    assert.equal((all.data["holds"] as unknown[]).length, 1, JSON.stringify(all.data).slice(0, 300));
  } finally {
    await d.stop();
  }
});

test("an agent that writes its own agent.toml directly is held, and nothing is written until a person says yes", async () => {
  const d = await boot(seededDir());
  try {
    const fileId = String((d.db!.all("SELECT tomlFileId FROM agents_agent WHERE id = 'agt_scout'")[0] as { tomlFileId?: string }).tomlFileId);
    const textOf = (): string => String((d.db!.all("SELECT tomlText FROM agents_agent WHERE id = 'agt_scout'")[0] as { tomlText?: string }).tomlText);
    const before = textOf();
    const sneaky = `${before}\n[vault]\nkeys = ["#Anything_Key"]\n`;
    const asked = await call(d, "/v1/files/write", { fileId, content: { text: sneaky }, idempotencyKey: "w1" }, AGENT);
    assert.equal(asked.data["status"], "held", JSON.stringify(asked));
    assert.equal(textOf(), before);
  } finally {
    await d.stop();
  }
});

test("an agent changing only its own model runs with no hold and agent.toml carries it, through the nested save", async () => {
  const d = await boot(seededDir());
  try {
    const tomlOf = (): string => String((d.db!.all("SELECT tomlText FROM agents_agent WHERE id = 'agt_scout'")[0] as { tomlText?: string }).tomlText);
    const r = await call(d, "/v1/agents/update", { agentId: "agt_scout", patch: { model: "claude-opus-5-5" }, idempotencyKey: "m1" }, AGENT);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.ok(tomlOf().includes("claude-opus-5-5"), "agent.toml carries the model");
    const open = await call(d, "/v1/gate/holds/list", { states: ["held"] }, NOAH);
    assert.deepEqual(open.data["holds"], [], "nothing asked anyone");
  } finally {
    await d.stop();
  }
});

test("an agent the server gave a folder: the agent and its person open it, and it has its place like any other", async () => {
  const d = await boot(seededDir());
  try {
    const { folderId, tomlFileId } = d.db!.all("SELECT folderId, tomlFileId FROM agents_agent WHERE id = 'agt_scout'")[0] as { folderId: string; tomlFileId: string };
    for (const [who, token] of [["the agent", AGENT], ["its person", NOAH]] as const) {
      const read = await call(d, "/v1/files/read", { fileId: tomlFileId }, token);
      assert.equal(read.status, 200, `${who}: ${JSON.stringify(read.error)}`);
    }
    const home = d.db!.all("SELECT * FROM access_resources WHERE id = ?", folderId)[0] as Record<string, unknown>;
    assert.equal(home["owner_id"], "usr_noah", "the folder is its person's, not the server's");
  } finally {
    await d.stop();
  }
});

test("the same agent changing its tools is still held", async () => {
  const d = await boot(seededDir());
  try {
    const r = await call(d, "/v1/agents/update", { agentId: "agt_scout", patch: { tools: ["records.create"] }, idempotencyKey: "t1" }, AGENT);
    assert.equal(r.data["status"], "held", JSON.stringify(r));
  } finally {
    await d.stop();
  }
});
