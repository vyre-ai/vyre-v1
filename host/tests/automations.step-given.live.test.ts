// A past run shows what each step was really given: the filled-in words, not the blanks, also for a step that failed.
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
import type { Daemon, DaemonOptions } from "../src/daemon/daemon.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const OWNER = "tok-usr_olivia";

function seededDir(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-given-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

const boot = (dir: string, extra: Partial<DaemonOptions> = {}): Promise<Daemon> =>
  startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "given-live",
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
      return t === OWNER
        ? { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "given-live" }
        : null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
    ...extra,
  });

const call = async (
  d: Daemon,
  p: string,
  body: unknown,
): Promise<{ status: number; data: Record<string, unknown>; text: string }> => {
  const r = await fetch(`${d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${OWNER}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  const text = await r.text();
  return { status: r.status, data: (JSON.parse(text) as { data?: Record<string, unknown> }).data ?? {}, text };
};
const ok = async (d: Daemon, p: string, body: unknown): Promise<Record<string, unknown>> => {
  const r = await call(d, p, body);
  assert.equal(r.status, 200, `${p}: ${r.text}`);
  return r.data;
};
async function until<T>(what: string, ms: number, look: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await look();
    if (v !== undefined) return v;
    assert.ok(Date.now() < end, `gave up waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

test("Given shows the words that were sent, for a step that worked and one that failed", async (t) => {
  const d = await boot(seededDir());
  t.after(() => d.stop());
  const made = await ok(d, "/v1/automations/create", {
    name: "Greet", idempotencyKey: "given-create",
    definition: {
      triggers: [{ key: "manual" }],
      nodes: [
        { id: "n1", key: "transform", input: { value: "NEW words {{trigger.input.who}}", mapping: { words: "value" } }, next: ["n2"] },
        { id: "n2", key: "http_request", input: { method: "GET", url: "https://127.0.0.1:1/{{trigger.input.who}}" } },
      ],
      start: ["n1"],
    },
  });
  const id = (made["automation"] as { id: string }).id;
  await ok(d, "/v1/automations/set_enabled", { automationId: id, enabled: true, idempotencyKey: "given-on" });
  const started = await ok(d, "/v1/automations/run", { automationId: id, payload: { who: "Ann" }, idempotencyKey: "given-run" });
  const runId = String(started["runId"] ?? (started["run"] as { id?: string } | undefined)?.id);
  const given = (step: string): Promise<string> =>
    until("the log of " + step, 20_000, async () => {
      const r = await call(d, "/v1/runs/step_io", { runId, step });
      const out = r.data as { input?: unknown };
      return r.status === 200 && out.input !== undefined && !JSON.stringify(out.input).includes("{{") ? JSON.stringify(out.input) : undefined;
    });
  assert.match(await given("n1"), /NEW words Ann/);
  assert.match(await given("n2"), /127\.0\.0\.1:1\/Ann/);
});
