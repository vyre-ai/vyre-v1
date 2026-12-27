// Automations and routines on a Space whose license has lapsed, through a booted daemon: nothing runs, the owner gets ONE item in Needs you
// (not one per time or per tick), renewing closes it and the runs start again. Removing the license check from the automations or routines
// seam makes runs appear while lapsed, so this test fails.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { DAY_MS, GRACE_DAYS, LICENSE_DAYS, encodeLicense, signLicense } from "../../kernel/src/license/file.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";
const TITLE = "Automations and reminders are not running";
const vyre = ed25519Pair();

const pick = <T>(o: unknown, ...p: string[]): T => p.reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], o) as T;
type Task = { id: string; title: string; state: string };

test("a lapsed Space runs no automation or routine and tells the owner once; renewing closes the item", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-skip-"));
  let clock = Date.now();
  const d: Daemon = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_lic", "--space-name", "Space", "--space-kind", "team"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    now: () => clock,
    platform: fakePlatform({
      os: "linux",
      hostname: "lic-skip",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000, tick: 3_600_000 },
    license: { build: { kind: "development", vyreKey: vyre.pub }, send: async () => Promise.reject(new Error("offline")), env: {} },
  });
  const call = async (token: string | null, cap: string, input: unknown): Promise<unknown> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
    const body = (await r.json()) as { data?: unknown };
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(body).slice(0, 400)}`);
    return body.data;
  };
  const refused = async (token: string, cap: string, input: unknown): Promise<void> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(input) });
    assert.equal(pick<string>(await r.json(), "error", "code"), "permission.license_required", `${cap} ${JSON.stringify(input)}`);
  };
  try {
    await d.scheduler.stop();
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await call(null, "identity.claim_owner", { code, spaceId: "spc_lic", username: "dana", displayName: "Dana", password: PASSWORD, ...device, keys: KEYS });
    const token = pick<string>(await call(null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device }), "session", "token");
    const spaceKey = pick<string>(await call(token, "license.status", {}), "spaceKey");
    let licences = 0;
    const renew = async () =>
      call(token, "license.install", {
        file: encodeLicense(
          signLicense({ id: `lic_${++licences}`, space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt: clock, expiresAt: clock + LICENSE_DAYS * DAY_MS, spaceKey }, vyre.seed),
        ),
      });
    const lapse = () => {
      clock += (LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 60_000;
    };
    await renew();
    const agentId = pick<string>(await call(token, "agents.create", { name: "Bookkeeper", idempotencyKey: "skip-agent" }), "agent", "agentId");
    await d.hooks?.pump?.();
    const automationId = async (name: string): Promise<string> => {
      const made = await call(token, "automations.create", {
        idempotencyKey: `skip-${name}`,
        name,
        definition: {
          triggers: [{ key: "schedule", config: { cron: "* * * * *", timezone: "UTC", missed: "skip" } }],
          nodes: [{ id: "note", key: "records.create", input: { type: "note_board", fields: { title: name } } }],
        },
      });
      const id = pick<string>(made, "automation", "id");
      await call(token, "automations.set_enabled", { automationId: id, enabled: true });
      return id;
    };
    const autos = [await automationId("Morning"), await automationId("Evening")];
    await call(token, "agents.routine.save", { agentId, title: "Remind me", cron: "* * * * *", prompt: "remind me", idempotencyKey: "skip-routine" });

    const passes = async (n: number) => {
      for (let i = 0; i < n; i++) {
        clock += 120_000;
        for (const job of ["automations.schedule_tick", "scheduler.wakes", "agents.routines_wake_sync", "automations.license_close"])
          if (d.hooks!.periodic.some((p) => p.name === job)) await d.hooks!.runPeriodic(job);
        await d.hooks?.pump?.();
      }
    };
    const autoRuns = async (): Promise<number> => {
      let n = 0;
      for (const id of autos)
        n += pick<unknown[]>(await call(token, "runs.list", { scope: "subject", subject: { type: "automation", id }, limit: 100 }), "runs").length;
      return n;
    };
    const routine = async () => pick<Array<{ enabled: boolean; lastRun?: { runId?: string } }>>(await call(token, "agents.routines.list", { agentId }), "routines")[0]!;
    const tasks = async () => pick<Task[]>(await call(token, "tasks.list", { scope: "all", kinds: ["unblock"], limit: 200 }), "tasks");
    const open = async () => (await tasks()).filter((t) => t.title === TITLE && !["canceled", "done"].includes(t.state));

    await passes(1); // licensed: a schedule counts from the moment it was made, so its first minute runs
    const licensed = await autoRuns();
    lapse();
    const lastRun = (await routine()).lastRun?.runId;
    const before = new Set((await tasks()).map((t) => t.id));
    await passes(4);
    assert.equal(await autoRuns(), licensed, "no automation run while lapsed");
    assert.equal((await routine()).lastRun?.runId, lastRun, "no routine run while lapsed");
    assert.equal((await routine()).enabled, true, "the routine is not paused by the license");
    const told = await tasks();
    assert.deepEqual(told.filter((t) => !before.has(t.id)).map((t) => t.title), [TITLE], "one item, and no failed or paused items");
    assert.equal((await open()).length, 1);

    const ran = await autoRuns();
    await renew();
    await passes(1);
    assert.equal((await open()).length, 0, "renewing closes the item");
    assert.ok((await autoRuns()) > ran, "automations run again");
    assert.notEqual((await routine()).lastRun?.runId, lastRun, "the routine runs again");

    const me = pick<string>(await call(token, "identity.whoami", {}), "principal", "id");
    const task = async (title: string) =>
      pick<string>(await call(token, "tasks.create", { title, assigned: { kind: "person", id: me }, idempotencyKey: `skip-${title}` }), "task", "id");
    const mine = [await task("Water the plants"), await task("Call the bank")];
    lapse();
    await passes(2);
    const again = await open();
    assert.equal(again.length, 1, "a new lapse is told again, once");
    // what the buttons on the pages send: Dismiss on the item, the tick on a task, Pause on an automation. What starts something, through the same calls, stays closed
    await refused(token, "tasks.act", { taskId: mine[0], action: "start" });
    await refused(token, "tasks.act", { taskId: again[0]!.id, action: "resolved" });
    await call(token, "tasks.act", { taskId: again[0]!.id, action: "cannot", note: "Dismiss" });
    assert.equal(pick<string>(await call(token, "tasks.act", { taskId: mine[0], action: "complete" }), "task", "state"), "done");
    assert.equal(pick<string>(await call(token, "tasks.act", { taskId: mine[1], action: "cancel" }), "task", "state"), "canceled");
    await refused(token, "tasks.act", { taskId: mine[0], action: "reopen" });
    assert.equal(pick<string>(await call(token, "automations.set_enabled", { automationId: autos[0], enabled: false }), "automation", "status"), "off");
    await refused(token, "automations.set_enabled", { automationId: autos[0], enabled: true });
    await passes(3);
    assert.equal((await open()).length, 0, "a closed item is not made again for the same lapse");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
