// A start that fails on a damaged database must END, even when ending sticks (ticket 773): only the next start answers people with the way back. The stuck exit is made on purpose with a preload that blocks
// the main thread for ever inside process.exit, which is what a deadlocked shutdown looks like from outside: nothing in the process can act any more.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { holdMarker } from "../src/daemon/damaged-db.ts";
import { standBy } from "../src/daemon/end-surely.ts";

const MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "daemon", "main.ts");
const STUCK = `process.on("exit", () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); });`;

const ended = (child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> =>
  new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));

async function damagedStart(stuck: boolean): Promise<{ code: number | null; signal: NodeJS.Signals | null; err: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-dmgends-"));
  const preload = path.join(dir, "stuck.mjs");
  fs.writeFileSync(preload, STUCK);
  fs.writeFileSync(path.join(dir, "modules.db"), Buffer.alloc(8192, 7));
  const child = spawn(
    process.execPath,
    [
      ...(stuck ? ["--import", pathToFileURL(preload).href] : []),
      ...["--experimental-strip-types", MAIN, "--role", "space", "--data-dir", dir],
      ...["--host", "127.0.0.1", "--port", "0", "--space", "spc_dmgends0001"],
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let err = "";
  child.stderr!.on("data", (c: Buffer) => (err += c.toString("utf8")));
  // the test\x27s own limit, well past the server\x27s: a server that never ends is what this is about
  const tooLong = setTimeout(() => child.kill("SIGTERM") && child.kill("SIGKILL"), 60_000);
  let over = false;
  tooLong.unref();
  try {
    const t = Date.now();
    const end = await ended(child);
    over = Date.now() - t >= 60_000;
    assert.equal(over, false, `still running after 60 s\n${err}`);
    return { ...end, err };
  } finally {
    clearTimeout(tooLong);
    fs.rmSync(holdMarker(dir), { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a damaged start whose exit sticks is still ended, after the line is said", { timeout: 90_000 }, async () => {
  const r = await damagedStart(true);
  assert.match(r.err, /^vyred: modules\.db is damaged/m);
  assert.equal(r.signal, "SIGKILL", r.err);
});

test("a damaged start that exits as it should still says 3", { timeout: 90_000 }, async () => {
  const r = await damagedStart(false);
  assert.equal(r.code, 3, r.err);
});

test("the helper leaves without killing anything once the pipe from its server closes", { timeout: 30_000 }, async () => {
  const helper = standBy(600_000)!;
  helper.ref();
  const done = ended(helper);
  helper.stdin!.end();
  assert.deepEqual(await done, { code: 0, signal: null });
});
