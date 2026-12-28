// The cut stops on an engine copy that is over seven days old while a newer one exists.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { type Listed, pinned, tooOld } from "./engine-age.ts";

const NOW = Date.parse("2026-12-28T00:00:00Z");
const ago = (days: number): string => new Date(NOW - days * 86_400_000).toISOString();
const listed = (ours: number, newest: number): Listed => ({ "dist-tags": { latest: "2.0" }, time: { "1.0": ago(ours), "2.0": ago(newest) } });

test("a copy over seven days old stops the cut when a newer one exists, and names it", () => {
  assert.equal(tooOld("claude", "1.0", listed(8, 1), NOW), "claude 1.0 came out 8 days ago, the newest is 2.0");
});

test("a copy of the last seven days goes out, and so does the newest one however old", () => {
  assert.equal(tooOld("claude", "1.0", listed(7, 1), NOW), "");
  assert.equal(tooOld("grok", "2.0", listed(90, 30), NOW), "");
  // a maker that takes its newest version back does not make ours old
  assert.equal(tooOld("codex", "1.0", listed(30, 40), NOW), "");
});

test("a list that does not say when a version came out stops the cut", () => {
  assert.match(tooOld("codex", "0.9", listed(1, 1), NOW), /does not say when/);
  assert.match(tooOld("codex", "1.0", {}, NOW), /does not say when/);
});

test("all three engines are read from the real pins file, and a file that names fewer stops the cut", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "../../modules/engine/engine-pins.ts"), "utf8");
  assert.deepEqual([...pinned(source).keys()].sort(), ["claude", "codex", "grok"]);
  assert.throws(() => pinned('program: "claude",\n version: "1.0",'), /codex, grok/);
});

// the public copy script runs this file by itself: the beta 20 copy was made that way and never passed cut-beta.ts
test("run by itself, it stops on an old engine and lets the newest one through", async () => {
  const server = http.createServer((req, res) => res.end(JSON.stringify({ "dist-tags": { latest: req.url?.includes("codex") ? "2.0" : "1.0" }, time: { "1.0": "2020-01-01T00:00:00Z", "2.0": "2020-02-01T00:00:00Z" } })));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "engine-age-"));
  const run = (codex: string): Promise<{ code: number; said: string }> => {
    const pins = path.join(dir, "engine-pins.ts");
    fs.writeFileSync(pins, ["claude", "codex", "grok"].map((p) => `program: "${p}",\n version: "${p === "codex" ? codex : "1.0"}",`).join("\n"));
    const env = { ...process.env, VYRE_ENGINE_REGISTRY: `http://127.0.0.1:${port}` };
    return new Promise((done) => execFile(process.execPath, [path.join(import.meta.dirname, "engine-age.ts"), pins], { env }, (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, said: stdout + stderr })));
  };
  try {
    const old = await run("1.0");
    assert.equal(old.code, 1);
    assert.match(old.said, /codex 1\.0 came out \d+ days ago, the newest is 2\.0/);
    assert.deepEqual(await run("2.0"), { code: 0, said: "engines: none is behind\n" });
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
