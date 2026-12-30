// A chat in a folder, three messages on a running server, the guide changing before the third: the folder gets no guide and a person's own CLAUDE.md stays.
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";

/** The fields this test reads from the answers it gets. */
type Answer = {
  folder: { id: string; folderId: string };
  flowId: string;
  provider: { id: string };
  agent: { agentId: string };
  thread: { threadId: string };
  roots: { key: string; folderId?: string }[];
  files: { name: string; fileId: string; version: number }[];
  messages: { author?: { kind?: string }; body?: string }[];
};

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p));

function seededDir(): string {
  const core = bootCore();
  const dir = tmp("vyre-chat-guide-live-");
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

const ON = process.env["VYRE_HEAVY_DOCKER"] === "1";
const skip: string | false = ON ? false : "needs VYRE_HEAVY_DOCKER=1 (the CLI runs in the real sandbox)";
const FAKE_CLI = fileURLToPath(new URL("./fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const KEY = "sk-ant-oat01-TESTsecretVALUE0123456789abcdefXYZ"; // secret-scan: fake

async function boot(dir: string): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({
      os: "linux",
      hostname: "chat-live",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    // the Vault value behind the account the Vault module's example names; the access check is vault.use through the pipeline
    vault: { secret: async () => KEY, signRs256: async () => "" },
    // the real CLI is swapped for the fake one, which the sandbox is given read-only; the sandbox is the platform's default (bwrap with the network wall on Linux)
    engineCli: { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] },
  });
}

async function call(d: Daemon, cap: string, input: unknown): Promise<{ status: number; data: Answer }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: (body.data ?? body) as Answer };
}

/** What the host logged at warn level or about the engine, so a reply that never comes says why. */
function hostLog(d: Daemon): string {
  d.sink.flush();
  const rows = new DatabaseSync(d.paths.logs, { readOnly: true })
    .prepare(
      "SELECT level, place, cap, msg, attrs FROM logs WHERE level >= 30 OR msg LIKE '%consumer%' OR msg LIKE '%bridge%' OR msg LIKE '%engine%' ORDER BY id DESC LIMIT 30",
    )
    .all() as Array<{ level: number; place: string | null; cap: string | null; msg: string; attrs: string | null }>;
  return JSON.stringify(
    rows.map((r) => `${r.level} ${r.place ?? ""} ${r.cap ?? ""} ${r.msg} ${String(r.attrs ?? "").slice(0, 300)}`),
  );
}

async function waitFor<T>(f: () => Promise<T | null>, ms = 40_000, why?: () => string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v !== null) return v;
    if (Date.now() > end) throw new Error(`waitFor: it never happened${why ? `; host log ${why()}` : ""}`);
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}


const MINE = "# My rules\nAlways answer in Malay.\n";
test("chat in a folder, three messages, the guide changing before the third", { skip, timeout: 240_000 }, async (t) => {
  const dir = seededDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const d = await boot(dir);
  try {
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
    });
    assert.equal(unlock.status, 204);
    const ok = async (cap: string, input: Record<string, unknown>): Promise<Answer> => {
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const vault = await ok("vault.folders.create", { idempotencyKey: "c-folder", name: "Accounts", scope: "mine" });
    const flow = await ok("providers.subscription_start", { idempotencyKey: "c-flow", providerKey: "claude-code" });
    await ok("vault.item.put", { idempotencyKey: "c-item", folderId: vault.folder.id, name: "Olivia_Claude", kind: "ai_subscription", fields: [{ key: "setup_token", value: KEY, secret: true }] });
    const provider = await ok("providers.subscription_complete", { flowId: flow.flowId });
    await ok("providers.set_space_use", { idempotencyKey: "c-use", providerId: provider.provider.id, allow: true });
    const dex = (await ok("agents.create", { name: "Dex", role: "You help.", idempotencyKey: "c-dex" })).agent.agentId;
    await ok("engine.pool.status", {});
    await d.hooks?.pump?.();
    const home = (await ok("files.tree", {})).roots.find((r) => r.key === "personal")!.folderId!;
    for (const [label, own] of [["Plain", false], ["Ruled", true]] as const) {
      const folderId = (await ok("files.folder.create", { parentId: home, name: label, idempotencyKey: `c-${label}` })).folder.folderId;
      if (own) await ok("files.create", { folderId, name: "CLAUDE.md", content: { text: MINE }, idempotencyKey: "c-mine" });
      const names = async (): Promise<string[]> => (await ok("files.list", { folder: folderId })).files.map((f) => f.name).sort();
      const replies = async (threadId: string): Promise<string[]> => {
        await d.hooks?.pump?.();
        const r = await ok("chat.messages.list", { threadId });
        return r.messages.filter((m) => m.author?.kind === "agent").map((m) => m.body ?? "");
      };
      const texts = [`writefile ${label}1.txt one`, `writefile ${label}2.txt two`, `writefile ${label}3.txt three`];
      const threadId = (await ok("threads.start", { kind: "chat", agentIds: [dex], folderId, first: texts[0], idempotencyKey: `c-start-${label}` })).thread.threadId;
      for (let n = 0; n < 3; n++) {
        if (n === 2) await ok("agents.update", { agentId: dex, patch: { name: own ? "Dex Ruled" : "Dex Renamed" }, idempotencyKey: `c-ren-${label}` });
        if (n > 0) await ok("chat.post", { threadId, body: texts[n], mentions: [{ kind: "agent", id: dex }], idempotencyKey: `c-post-${label}-${n}` });
        const said = await waitFor(async () => { const all = await replies(threadId); return all.length > n ? all : null; }, 60_000, () => hostLog(d));
        const list = await names();
        console.log(label, "after message", n + 1, "reply:", JSON.stringify(said[said.length - 1]!.slice(0, 80)), "folder:", list.join(","));
      }
      const list = await names();
      console.log(label, "all replies:", JSON.stringify((await replies(threadId)).map((s) => s.slice(0, 40))));
      assert.deepEqual(list, [...(own ? ["CLAUDE.md"] : []), `${label}1.txt`, `${label}2.txt`, `${label}3.txt`].sort());
      if (own) {
        const file = (await ok("files.list", { folder: folderId })).files.find((f) => f.name === "CLAUDE.md")!;
        const read = await ok("files.read", { fileId: file.fileId });
        console.log("own CLAUDE.md version", file.version, JSON.stringify(read).slice(0, 200));
        assert.ok(JSON.stringify(read).includes("Always answer in Malay."));
        assert.ok(!JSON.stringify(read).includes("Written by Vyre"));
      }
    }
  } finally {
    await d.stop();
  }
});
