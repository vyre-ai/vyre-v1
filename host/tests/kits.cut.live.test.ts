// A power cut between the two halves of a create leaves the first half behind: an agent's folder with no agent, a Journey's record type with no Journey. The next create finishes it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";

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
  const dir = tmp("vyre-kits-cut-");
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

/** A code root that is the real one, except host/modules.json lists kits as live (the live flip is P-CI_02); kits/ is the real shipped directory. */
function codeRootWithKitsLive(): string {
  const root = tmp("vyre-kits-cut-root-");
  for (const name of fs.readdirSync(CODE_ROOT)) {
    if (name.startsWith(".") || name === "host") continue;
    fs.symlinkSync(path.join(CODE_ROOT, name), path.join(root, name));
  }
  fs.mkdirSync(path.join(root, "host"));
  for (const name of fs.readdirSync(path.join(CODE_ROOT, "host"))) {
    if (name !== "modules.json") fs.symlinkSync(path.join(CODE_ROOT, "host", name), path.join(root, "host", name));
  }
  const list = JSON.parse(fs.readFileSync(path.join(CODE_ROOT, "host/modules.json"), "utf8")) as {
    modules: { id: string; status: string }[];
  };
  const kits = list.modules.find((m) => m.id === "kits");
  assert.ok(kits, "kits is in host/modules.json");
  kits.status = "live";
  fs.writeFileSync(path.join(root, "host/modules.json"), JSON.stringify(list));
  return root;
}

async function boot(dir: string, codeRoot: string): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    codeRoot,
    platform: fakePlatform({
      os: "linux",
      hostname: "kits-cut",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
}

interface Answer {
  agent: { agentId: string; folderId: string };
  folder: { folderId: string; path?: string; deletedAt?: number };
  folders: { folderId: string; path: string }[];
  journey: { recordType: string };
  kits: { key: string; kitId: string }[];
  forms: { formId: string; name: string }[];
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

const STAGES = ["new", "done"].map((key, order) => ({
  key,
  title: key === "new" ? "New" : "Done",
  order,
  tasks: [],
  automations: [],
  exit: { requireTasks: false },
  ...(key === "done" ? { final: true } : {}),
}));

/** Runs `run` while the last write of a create fails, the state a power cut at that moment leaves behind. */
async function cutBefore(dir: string, table: string, run: () => Promise<{ status: number }>): Promise<void> {
  const file = fs.readdirSync(dir).filter((f) => f.endsWith(".db"));
  const found = file.find((f) => {
    const db = new DatabaseSync(path.join(dir, f));
    const hit = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table) !== undefined;
    db.close();
    return hit;
  });
  assert.ok(found, `${table} is in ${file.join(", ")}`);
  const db = new DatabaseSync(path.join(dir, found));
  db.exec(`CREATE TRIGGER cut BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'cut'); END`);
  try {
    assert.notEqual((await run()).status, 200, "the first try was cut");
  } finally {
    db.exec("DROP TRIGGER cut");
    db.close();
  }
}

async function withKit(run: (d: Daemon, dir: string) => Promise<void>): Promise<void> {
  const dir = seededDir();
  const d = await boot(dir, codeRootWithKitsLive());
  try {
    const listed = await call(d, "kits.list", {});
    const kit = listed.data.kits.find((k) => k.key === "harbor-studio")!;
    const done = await call(d, "kits.install", { kitId: kit.kitId, accepted: true });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    await run(d, dir);
  } finally {
    await d.stop();
  }
}

const rootId = async (d: Daemon): Promise<string> => {
  const found = await call(d, "files.folder.search", { q: "Agents", scope: "folders", limit: 50 });
  return found.data.folders.find((f) => f.path === "Agents")!.folderId;
};

test("an agent whose creation was cut after its folder is made by the next try", async () => {
  await withKit(async (d, dir) => {
    const input = { name: "Intake clerk", role: "Takes intake" };
    await cutBefore(dir, "agents_agent", () => call(d, "agents.create", { ...input, idempotencyKey: "first-try" }));
    const made = await call(d, "agents.create", { ...input, idempotencyKey: "second-try" });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const got = await call(d, "files.folder.get", { folderId: made.data.agent.folderId });
    assert.equal(got.data.folder?.path, "Agents/Intake clerk", JSON.stringify(got.data));
  });
});

test("a folder a person made under Agents is never taken over", async () => {
  await withKit(async (d) => {
    const own = await call(d, "files.folder.create", {
      parentId: await rootId(d),
      name: "Intake clerk",
      idempotencyKey: "own-folder",
    });
    assert.equal(own.status, 200, JSON.stringify(own.data));
    const made = await call(d, "agents.create", { name: "Intake clerk", idempotencyKey: "over-own" });
    assert.notEqual(made.status, 200);
    const still = await call(d, "files.folder.get", { folderId: own.data.folder.folderId });
    assert.equal(still.data.folder.deletedAt, undefined);
  });
});

test("a Journey whose creation was cut after its record type is made by the next try", async () => {
  await withKit(async (d, dir) => {
    const input = { name: "Client intake", subjectType: "commission", stages: STAGES };
    await cutBefore(dir, "journeys_defs", () => call(d, "journeys.create", { ...input, idempotencyKey: "first-try" }));
    const made = await call(d, "journeys.create", { ...input, idempotencyKey: "second-try" });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    assert.equal(made.data.journey.recordType, "journey_client_intake");
  });
});

test("a leftover record type that someone changed since is never taken over", async () => {
  await withKit(async (d, dir) => {
    const input = { name: "Client intake", subjectType: "commission", stages: STAGES };
    await cutBefore(dir, "journeys_defs", () => call(d, "journeys.create", { ...input, idempotencyKey: "first-try" }));
    const changed = await call(d, "schema.apply", {
      ops: [{ op: "field.add", type: "journey_client_intake", field: "mine", def: { type: "text", title: "Mine" } }],
      reason: "my own",
      idempotencyKey: "own-field",
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    const made = await call(d, "journeys.create", { ...input, idempotencyKey: "over-own" });
    assert.notEqual(made.status, 200);
  });
});

test("a part someone deleted after a stopped Add is made again by the next press", async () => {
  const d = await boot(seededDir(), codeRootWithKitsLive());
  try {
    const mine = await call(d, "agents.create", { name: "Intake clerk", idempotencyKey: "mine" });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));
    const listed = await call(d, "kits.list", {});
    const kitId = listed.data.kits.find((k) => k.key === "law-firm-intake")!.kitId;
    const stopped = await call(d, "kits.install", { kitId, accepted: true });
    assert.notEqual(stopped.status, 200);
    assert.doesNotMatch(JSON.stringify(stopped.data), /exists What/);
    const forms = async (): Promise<{ formId: string; name: string }[]> =>
      (await call(d, "forms.list", {})).data.forms;
    const left = (await forms()).find((f) => f.name === "Contact us");
    assert.ok(left, "the form stayed");
    const gone = await call(d, "forms.delete", { formId: left.formId, idempotencyKey: "gone" });
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    const moved = await call(d, "agents.update", {
      agentId: mine.data.agent.agentId,
      patch: { name: "Other clerk" },
      idempotencyKey: "rename",
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    const done = await call(d, "kits.install", { kitId, accepted: true });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal((await forms()).filter((f) => f.name === "Contact us").length, 1);
  } finally {
    await d.stop();
  }
});
