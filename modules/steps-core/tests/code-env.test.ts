// What the Code step's sandbox is started with: no environment of the daemon at either layer. spawn gets an empty environment, and bwrap clears what it inherits and sets only an allow-list.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SPAWN_ENV, readResult, wallCommand } from "../code-sandbox.ts";
import { toolProxyEnv } from "../../../sandbox/src/index.ts";

const SECRET = "daemon-secret-7731"; // secret-scan: fake
const setenvOf = (args: readonly string[]): Record<string, string> =>
  Object.fromEntries(
    args.flatMap((x, k) => (x === "--setenv" ? [[args[k + 1] as string, args[k + 2] as string]] : [])),
  );

function command(hosts: string[]): { w: ReturnType<typeof wallCommand>; dir: string } {
  const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-code-env-")));
  const root = path.join(data, "code");
  const dir = path.join(root, "run-abc123");
  fs.mkdirSync(dir, { recursive: true });
  return {
    w: wallCommand(
      { dataDir: data, node: "/usr/bin/node" },
      fs.realpathSync(root),
      fs.realpathSync(dir),
      hosts,
      "/tmp/vyre-net-unit",
    ),
    dir: data,
  };
}

test("the sandbox process is spawned with an empty environment, whatever the daemon holds", () => {
  process.env["DAEMON_ONLY_SECRET"] = SECRET;
  try {
    assert.deepEqual(Object.keys(SPAWN_ENV), []);
    const { w, dir } = command([]);
    assert.deepEqual(w.env, {});
    assert.equal(
      w.args.some((a) => a.includes(SECRET)),
      false,
      "the daemon's secret is nowhere in the command",
    );
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    delete process.env["DAEMON_ONLY_SECRET"];
  }
});

test("bwrap clears its environment and sets exactly the allow-list: no hosts named, and with hosts named", () => {
  process.env["DAEMON_ONLY_SECRET"] = SECRET;
  try {
    const none = command([]);
    assert.ok(
      none.w.args.indexOf("--clearenv") >= 0 && none.w.args.indexOf("--clearenv") < none.w.args.indexOf("--setenv"),
      "cleared before anything is set",
    );
    // the wall's own variables (lane l-openweb: the tools' proxy settings, and git over ssh through the wall); the wall decides what any of them reaches
    const base = ["HOME", "PATH", "LANG", ...Object.keys(toolProxyEnv("http://127.0.0.1:1")), "GIT_SSH_COMMAND"];
    const keysNone = Object.keys(setenvOf(none.w.args)).sort();
    assert.ok(
      keysNone.every((k) => [...base, "VYRE_CODE_NET"].includes(k)),
      `unexpected variables: ${keysNone.join(", ")}`,
    );
    assert.equal(keysNone.includes("VYRE_CODE_NET"), false, "no host named: the step's own fetch is taken away");
    const named = command(["api.example.com"]);
    const keysNamed = Object.keys(setenvOf(named.w.args)).sort();
    assert.deepEqual(keysNamed, [...new Set([...keysNone, "NODE_USE_ENV_PROXY", "VYRE_CODE_NET"])].sort());
    for (const c of [none, named]) {
      assert.equal(JSON.stringify(setenvOf(c.w.args)).includes(SECRET), false);
      fs.rmSync(c.dir, { recursive: true, force: true });
    }
  } finally {
    delete process.env["DAEMON_ONLY_SECRET"];
  }
});

test("a sandbox that ends without a result is read by the status the bridge reports: processor time, memory, or neither", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-code-status-")));
  try {
    const end =
      (
        code: number | null,
        extra: { signal?: NodeJS.Signals | null; stderr?: string; timedOut?: boolean } = {},
      ): (() => unknown) =>
      () =>
        readResult(
          dir,
          { code, signal: extra.signal ?? null, stderr: extra.stderr ?? "", timedOut: extra.timedOut ?? false },
          2,
          64,
          128,
        );
    assert.throws(
      end(152),
      (e: { error?: { code?: string; message?: string } }) =>
        e.error?.code === "timeout.deadline" && /processor time/.test(e.error.message ?? ""),
      "SIGXCPU",
    );
    assert.throws(
      end(137),
      (e: { error?: { code?: string } }) => e.error?.code === "timeout.deadline",
      "SIGKILL from the kernel's hard limit",
    );
    assert.throws(
      end(134),
      (e: { error?: { message?: string } }) => /memory/.test(e.error?.message ?? ""),
      "SIGABRT: V8 aborts when the heap is full",
    );
    assert.throws(
      end(null, { timedOut: true }),
      (e: { error?: { code?: string } }) => e.error?.code === "timeout.deadline",
      "the wall clock",
    );
    assert.throws(
      end(128),
      (e: { error?: { message?: string } }) => /did not finish/.test(e.error?.message ?? ""),
      "128 alone says nothing about why",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("every folder the command shows the code is there, so bwrap can start: the run folder, the scratch folder and its protected part", () => {
  const { w, dir } = command([]);
  const shown = w.args.flatMap((x, k) => (x === "--bind" || x === "--ro-bind" ? [w.args[k + 1] as string] : []));
  const ours = shown.filter((p) => p.startsWith(`${dir}/`));
  assert.ok(ours.some((p) => p.endsWith("/vyre-link")), "the protected part of the scratch folder is shown");
  for (const p of ours) assert.equal(fs.existsSync(p), true, `${p} is there`);
  fs.rmSync(dir, { recursive: true, force: true });
});
