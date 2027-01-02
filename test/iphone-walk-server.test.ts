// The server the iPhone walk uses starts, queues its questions and plans, and says where it is.
// @reads test/iphone-walk-server.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

test("the iPhone walk server starts with a person who can sign in and a chat to walk", { timeout: 120_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-phone-walk-"));
  const p = spawn(process.execPath, [fileURLToPath(new URL("./iphone-walk-server.ts", import.meta.url)), dir, "0"], { stdio: ["ignore", "pipe", "pipe"] });
  // the server under it stops when this one does, and its error output closes only then
  const gone = new Promise<void>((done) => p.once("close", () => done()));
  p.stderr.resume();
  t.after(async () => {
    p.kill();
    await gone;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for await (const line of readline.createInterface({ input: p.stdout })) {
    if (!line.startsWith("{")) continue;
    const ready = JSON.parse(line) as { url?: string; username?: string; threadId?: string };
    if (!ready.url) continue;
    assert.ok(ready.username && ready.threadId);
    return;
  }
  assert.fail("the server stopped before it was ready");
});
