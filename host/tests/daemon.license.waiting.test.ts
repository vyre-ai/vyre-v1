// An automation that is under way when the license ends, through a booted daemon: it wakes (its task is finished, its time comes), may do nothing,
// and waits. It keeps its place through a restart and goes on once, from where it was, when the license is back. Taking the wait out of the run engine
// (modules/runs/handlers/engine.ts, "an active license") makes these runs fail for good, so this test fails.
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
const vyre = ed25519Pair();

const pick = <T>(o: unknown, ...p: string[]): T => p.reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], o) as T;
type Step = Record<string, unknown>;


/** The license is over for sure this long after it was given. */
const OVER = (LICENSE_DAYS + GRACE_DAYS) * DAY_MS + 60_000;

test("an automation that wakes without a license waits, and goes on once when the license is back", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-wait-"));
  let clock = Date.now();
  const boot = async (): Promise<Daemon> => {
    const up = await startDaemon({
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
    await up.scheduler.stop();
    return up;
  };
  const realFetch = globalThis.fetch;
  let askedAi = 0;
  globalThis.fetch = (async (u: string | URL | Request, i?: RequestInit) => {
    if (!String(u instanceof Request ? u.url : u).startsWith("https://api.openai.com")) return realFetch(u, i);
    if (i?.method === "POST") askedAi += 1;
    return Response.json({ data: [] });
  }) as typeof fetch;
  let d = await boot();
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
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await call(null, "identity.claim_owner", { code, spaceId: "spc_lic", username: "dana", displayName: "Dana", password: PASSWORD, ...device, keys: KEYS });
    const signIn = async () => pick<string>(await call(null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device }), "session", "token");
    let token = await signIn();
    let licences = 0;
    const renew = async () => {
      const spaceKey = pick<string>(await call(token, "license.status", {}), "spaceKey");
      await call(token, "license.install", {
        file: encodeLicense(
          signLicense({ id: `lic_${++licences}`, space: "spc_a", customer: "Acme", seats: 5, features: [], issuedAt: clock, expiresAt: clock + LICENSE_DAYS * DAY_MS, spaceKey }, vyre.seed),
        ),
      });
    };
    await renew();
    const me = pick<string>(await call(token, "identity.whoami", {}), "principal", "id");

    type Run = { status: string; waitReason?: string };
    const runOf = async (runId: string) => pick<Run>(await call(token, "runs.get", { runId }), "run");
    const on = async (runId: string) => {
      const r = await runOf(runId);
      return r.status === "waiting" ? `waiting for ${r.waitReason}` : r.status;
    };
    /** Hands the events round until the run is where it should be: every turn asks the server over its own address. */
    const reaches = async (runId: string, want: string) => {
      const end = performance.now() + 20_000;
      let is = "";
      while ((is = await on(runId)) !== want && performance.now() < end) {
        await d.hooks?.pump?.();
        await d.hooks!.runPeriodic("runs.sweep_waits");
      }
      assert.equal(is, want, JSON.stringify(await call(token, "runs.steps", { runId })).slice(0, 900));
    };
    const start = async (name: string, first: Step, next: Step = { id: "note", key: "records.create", input: { type: "note_board", fields: { title: name } } }): Promise<string> => {
      const made = await call(token, "automations.create", {
        idempotencyKey: `wait-${name}`,
        name,
        definition: { triggers: [{ key: "manual" }], nodes: [first, next] },
      });
      const automationId = pick<string>(made, "automation", "id");
      await call(token, "automations.set_enabled", { automationId, enabled: true });
      const ran = (await call(token, "automations.run", { automationId, idempotencyKey: `run-${name}` })) as { runId?: string; run?: { id: string } };
      return (ran.runId ?? ran.run?.id)!;
    };
    const asks = (title: string): Step => ({ id: "ask", key: "create_task", input: { title, assigned: { kind: "person", id: me }, wait: true } });
    const tasks = async (title: string) =>
      pick<Array<{ id: string; title: string }>>(await call(token, "tasks.list", { scope: "all", limit: 200 }), "tasks").filter((t) => t.title === title);
    const boards = async (title: string): Promise<number> =>
      pick<Array<{ fields?: { title?: string } }>>(await call(token, "records.query", { type: "note_board", limit: 200 }), "rows").filter((r) => r.fields?.title === title).length;

    const names = ["Ticked", "Cancelled", "Timed"] as const;
    const runs = {
      Ticked: await start("Ticked", asks("Call the bank")),
      Cancelled: await start("Cancelled", asks("Water the plants")),
      Timed: await start("Timed", { id: "pause", key: "wait", input: { forDuration: "2d" } }),
    };
    // an AI account that nobody answers behind: only that the step waits for the license, and asks no AI, is looked at here
    const unlocked = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
    });
    assert.equal(unlocked.status, 204);
    await call(token, "providers.add", { idempotencyKey: "wait-ai", providerKey: "openai", connection: "api_key", apiKey: `sk-${"0".repeat(32)}`, scope: "mine" });
    const thenAi = await start("Then AI", asks("Read the letter"), { id: "sum", key: "ai", input: { prompt: "Sum it up" } });
    await reaches(thenAi, "waiting for approval");
    await reaches(runs.Ticked, "waiting for approval");
    await reaches(runs.Cancelled, "waiting for approval");
    await reaches(runs.Timed, "waiting for background");

    clock += OVER;
    token = await signIn();
    await call(token, "tasks.act", { taskId: (await tasks("Call the bank"))[0]!.id, action: "complete" });
    await call(token, "tasks.act", { taskId: (await tasks("Water the plants"))[0]!.id, action: "cancel" });
    await call(token, "tasks.act", { taskId: (await tasks("Read the letter"))[0]!.id, action: "complete" });
    const waits = async () => {
      await reaches(thenAi, "waiting for background");
      await reaches(runs.Ticked, "waiting for background");
      await reaches(runs.Cancelled, "waiting for background");
      await d.hooks!.runPeriodic("runs.sweep_waits");
      await d.hooks?.pump?.();
      await reaches(runs.Timed, "waiting for background");
      assert.equal(askedAi, 0, "no AI was asked");
      for (const n of names) assert.equal(await boards(n), 0, `${n}: no work without a license`);
    };
    await waits();
    clock += 2 * 3_600_000; // it looks again by itself, and still waits
    await waits();

    await d.stop();
    d = await boot();
    token = await signIn();
    await waits();

    await renew();
    for (const n of names) await reaches(runs[n], "succeeded");
    await d.hooks?.pump?.();
    for (const n of names) assert.equal(await boards(n), 1, `${n}: the next step ran once`);
    assert.equal((await tasks("Call the bank")).length, 1, "nobody is asked again for what they already did");
    assert.equal((await tasks("Water the plants")).length, 1);
  } finally {
    await d.stop();
    globalThis.fetch = realFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
