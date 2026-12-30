// The engine's own command line on a booted server: a command that breaks or sends something waits for a person through the real door, Gate and tasks.
//   - looking runs and asks nobody
//   - a command that asks first is held with a task, runs once after the yes, and asks again the next time
//   - the yes is for that command in that folder, and never for another
//   - an agent that calls the yes itself is held like any other
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { createCtxSeal } from "../src/ctx/seal.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";

const KEY = { key: "gate-test-seal-key-0123456789abcdef", keyId: "k1" };
const AGENT = "agt_scout";
const OLIVIA = "usr_olivia";

function seededDir(t: TestContext): string {
  const core = bootCore();
  const r = core.store.appendBatch([
    {
      id: "evt_cmdtest_0001",
      type: "grant.created",
      sv: 1,
      trace_id: "c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
      actor: "svc_seed",
      vis: "space" as const,
      entity: "grant",
      entity_id: "gr_scout_spc",
      payload: { id: "gr_scout_spc", subject_kind: "actor", subject_id: AGENT, resource_type: "space", resource_id: CORE_SPACE, level: "use", by: OLIVIA },
    },
  ]);
  assert.ok(r[0]!.ok, "seed event accepted");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-command-asks-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

async function boot(dir: string): Promise<Daemon> {
  let token = "";
  const caddy: FetchFn = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "command-asks-test",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddy,
    http: () => Promise.resolve({ status: 404, headers: { get: () => null }, text: () => Promise.resolve("{}") }),
    sealKey: KEY,
    seams: {
      files: { read: () => Promise.reject(new Error("no files")) },
      blobs: { put: () => Promise.reject(new Error("no blobs")) },
      members: { emails: () => Promise.resolve([]) },
    },
    session: (h) => {
      if (h["authorization"] !== `Bearer ${token}`) return null;
      return h["x-test-as"] === "agent"
        ? { space: CORE_SPACE, principal: { kind: "agent", id: AGENT }, actingFor: OLIVIA, device: "test-device" }
        : { space: CORE_SPACE, principal: { kind: "person", id: OLIVIA }, device: "test-device" };
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, tick: 3_600_000 },
  });
  token = d.token;
  return d;
}

const post = (d: Daemon, p: string, body: unknown, as: "agent" | "person" = "agent") =>
  fetch(`${d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${d.token}`, ...(as === "agent" ? { "x-test-as": "agent" } : {}) },
    body: JSON.stringify(body),
  });
interface Hold { id: string; state: string; decision_id: string; payload_hash: string; cap_name: string }
const holds = (d: Daemon): Hold[] => d.db!.all("SELECT id, state, decision_id, payload_hash, cap_name FROM gate_holds ORDER BY created_at") as never;
const check = (d: Daemon, command: string, folder = "/work/site") => post(d, "/v1/terminal/command/check", { command, folder });

/** The task of a held command, as the agent's hook reads it. */
async function waiting(r: Response): Promise<string> {
  const text = await r.text();
  const b = JSON.parse(text) as { error?: { code: string; details?: { cap?: string; taskId?: string } } };
  assert.equal(b.error?.code, "permission.needs_approval", text);
  assert.equal(b.error.details?.cap, "terminal.command.allow", text);
  assert.match(b.error.details?.taskId ?? "", /^tsk_[0-9a-z]+$/);
  return b.error.details!.taskId!;
}
function release(d: Daemon, h: Hold, task: string): Promise<Response> {
  const claims = { v: 1, task, hold: h.id, decision: h.decision_id, hash: h.payload_hash, by: OLIVIA, forPerson: null, device: null, exp: Date.now() + 600_000 };
  const sealed = createCtxSeal(KEY).seal(new TextEncoder().encode(JSON.stringify(claims)), "tasks.approval");
  return post(d, "/v1/gate/release", { holdId: h.id, taskId: task, approvalToken: `apv_${Buffer.from(JSON.stringify(sealed)).toString("base64url")}` }, "person");
}
const ok = async (r: Response, why: string) => assert.equal(r.status, 200, `${why}: ${await r.clone().text()}`);

test("an agent's own command line: looking is free, a dangerous command waits, runs once after a yes, then asks again", async (t) => {
  const d = await boot(seededDir(t));
  try {
    for (const c of ["git status", "ls -la", "docker ps", "cat README.md | head -5"]) await ok(await check(d, c), c);
    assert.equal(holds(d).length, 0, "looking asks nobody");

    const down = "docker compose down -v";
    const task = await waiting(await check(d, down));
    const [h] = holds(d);
    assert.deepEqual([holds(d).length, h!.state, h!.cap_name], [1, "held", "terminal.command.allow"]);
    await ok(await post(d, "/v1/tasks/get", { taskId: task }, "person"), "the person can open the question");

    await ok(await release(d, h!, task), "the yes");
    await waiting(await check(d, down, "/work/other"));
    await waiting(await check(d, "docker compose -p live down -v"));
    await ok(await check(d, down), "the approved command");
    await waiting(await check(d, down));
  } finally {
    await d.stop();
  }
});

test("a push, a deploy, an overlong command and a yes the agent asks for itself all wait", async (t) => {
  const d = await boot(seededDir(t));
  try {
    for (const c of ["git push origin main", "vercel deploy --prod", "psql live -c 'drop table a'", `echo ${"a".repeat(200_000)}`]) await waiting(await check(d, c));
    const own = await post(d, "/v1/terminal/command/allow", { command: "git push", folder: "/work/site" });
    assert.equal(own.status, 202, await own.clone().text());
    await waiting(await check(d, "git push"));
  } finally {
    await d.stop();
  }
});
