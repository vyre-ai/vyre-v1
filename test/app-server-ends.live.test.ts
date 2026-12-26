// The app's own server never stays behind (25 Dec 2026: two old servers were found on a Mac, one eight days old, beside the new one). Real servers, started as the app starts them.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { alive, app, appArgs, ENTRY, gone, HELD_OPEN, listening, oldEntry, PROGRAM } from "./support/app-server-stand-ins.ts";

const skip = process.platform === "win32" ? "process numbers and signals of macOS and Linux" : false;

/** A folder with a space in its name, as "Application Support" has, and an accent, as a person's name can have; what the test started is ended after it. */
function place(t: TestContext): { dir: string; ends: (pid: number | undefined) => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "app daté "));
  const pids: number[] = [];
  t.after(() => {
    for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, ends: (pid) => void (pid && pids.push(pid)) };
}
const start = (dir: string, env: NodeJS.ProcessEnv = {}, before: string[] = []): ChildProcess =>
  spawn(process.execPath, [...before, ...appArgs(ENTRY, dir)], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, ...env },
  });
const info = (dir: string): { pid: number; url: string } | null => {
  const file = path.join(dir, "vyred.json");
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { pid: number; url: string }) : null;
};

test("asked to stop, the server ends even when something in it was never closed", { skip }, async (t) => {
  const { dir, ends } = place(t);
  const server = start(dir, {}, ["--import", HELD_OPEN]);
  ends(server.pid);
  assert.ok(await listening(server));
  const token = fs.readFileSync(path.join(dir, "admin.token"), "utf8").trim();
  const asked = await fetch(`${info(dir)?.url}/local/daemon/stop`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(asked.status, 202);
  const code = await Promise.race([
    new Promise((r) => server.once("exit", (c) => r(c))),
    new Promise((r) => setTimeout(() => r("still running"), 10_000)),
  ]);
  assert.equal(code, 0);
  assert.equal(info(dir), null, "it signed off before it ended");
});

test("the app is killed: its server stops by itself and signs off", { skip }, async (t) => {
  const { dir, ends } = place(t);
  const one = await app(appArgs(ENTRY, dir), { TEST_SAY_APP: "1" });
  ends(one.server);
  ends(one.app.pid);
  assert.equal(info(dir)?.pid, one.server);
  one.app.kill("SIGKILL");
  assert.ok(await gone(one.server, 15_000), "the server outlived its app");
  assert.equal(info(dir), null, "it stopped cleanly, it was not cut off");
});

test("the next start ends what the app left behind on this folder, and nothing else", { skip }, async (t) => {
  const { dir, ends } = place(t);
  const mine = path.join(dir, "vyred");
  const other = path.join(dir, "vyred two");
  const old = oldEntry(dir);
  // still working, its app crashed; it signed the folder, so without an end the new one could not start
  const crashed = await app(appArgs(ENTRY, mine));
  // signed off long ago and never ended
  const stuck = await app(appArgs(old, mine));
  // another folder, and one whose app is still open
  const elsewhere = await app(appArgs(old, other));
  const inUse = await app(appArgs(old, mine));
  for (const a of [crashed, stuck, elsewhere, inUse]) {
    ends(a.server);
    ends(a.app.pid);
  }
  for (const a of [crashed, stuck, elsewhere]) a.app.kill("SIGKILL");
  assert.ok(await gone(crashed.app.pid!, 5_000));

  // a shell left in the background (an agent's, say) that only has the server's start line in its words
  const words = `${PROGRAM} ${appArgs(old, mine).join(" ")}`;
  const shells = [`sleep 30; : ${words}`, `sleep 30; : "${words}"`].map((script) =>
    Number(spawnSync("sh", ["-c", `/bin/sh -c '${script}' >/dev/null 2>&1 & echo $!`], { encoding: "utf8" }).stdout),
  );
  for (const shell of shells) {
    ends(shell);
    assert.ok(alive(shell));
  }

  // an app on a Mac gets no language from the system
  const next = start(mine, { VYRE_APP_PID: String(process.pid), LANG: "", LC_ALL: "", LC_CTYPE: "" });
  ends(next.pid);
  assert.ok(await listening(next), "the new server started");
  assert.equal(info(mine)?.pid, next.pid);
  assert.equal(alive(crashed.server), false, "the crashed app's server ended");
  assert.equal(alive(stuck.server), false, "the stuck one ended");
  assert.equal(alive(elsewhere.server), true, "a server on another folder is left alone");
  assert.equal(alive(inUse.server), true, "a server whose app is open is left alone");
  assert.deepEqual(shells.map(alive), [true, true], "a program that only mentions a server is left alone");
});

test("a server that no app started ends nobody", { skip }, async (t) => {
  const { dir, ends } = place(t);
  const mine = path.join(dir, "vyred");
  const stuck = await app(appArgs(oldEntry(dir), mine));
  ends(stuck.server);
  ends(stuck.app.pid);
  stuck.app.kill("SIGKILL");
  assert.ok(await gone(stuck.app.pid!, 5_000));
  const next = start(mine);
  ends(next.pid);
  assert.ok(await listening(next));
  assert.equal(alive(stuck.server), true);
});

test("a damaged server that only answers with the reason ends with its app too", { skip }, async (t) => {
  const { hold } = await import("../host/src/daemon/damaged-db.ts");
  let leave = (): void => {};
  const gone = new Promise<void>((r) => (leave = r));
  const held = hold("vyred: damaged", "127.0.0.1", 0, gone);
  leave();
  const code = await Promise.race([held, new Promise((r) => setTimeout(() => r("still there"), 5_000).unref())]);
  assert.equal(code, 0);
});

test("the app says who it is to every server it starts", () => {
  const rust = fs.readFileSync(new URL("../apps/desktop/src-tauri/src/sidecar.rs", import.meta.url), "utf8");
  assert.match(rust, /\.env\(\s*"VYRE_APP_PID"\s*,\s*std::process::id\(\)\.to_string\(\)\s*,?\s*\)/);
});
