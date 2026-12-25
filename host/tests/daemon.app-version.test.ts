// The desktop app starts its own server with VYRE_CACHE_VERSION (its own version) and no VYRE_VERSION (apps/desktop/src-tauri/src/sidecar.rs).
// The server must say that version, or the app tells the person "Personal still runs Vyre 0.0.0-dev" about a server that came inside it.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "daemon", "main.ts");

test("the server the desktop app starts says the app\x27s version", { timeout: 28_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-appver-"));
  const env: NodeJS.ProcessEnv = { ...process.env, VYRE_CACHE_VERSION: "2.0.0-app.7" };
  delete env["VYRE_VERSION"];
  const args = ["--experimental-strip-types", MAIN, "--role", "space,device", "--data-dir", dir, "--host", "127.0.0.1",
    "--port", "0", "--space-kind", "personal", "--space-name", "Personal", "--space", "spc_appver000001"];
  const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  const gone = new Promise<void>((r) => child.once("exit", () => r()));
  try {
    const at = await new Promise<string>((resolve, reject) => {
      let said = "";
      const hear = (c: Buffer): void => {
        said += c.toString("utf8");
        const m = /listening on (?:http:\/\/)?(127\.0\.0\.1:\d+)/.exec(said);
        if (m) resolve(`http://${m[1]}`);
      };
      child.stdout.on("data", hear);
      child.stderr.on("data", hear);
      child.once("exit", (c) => reject(new Error(`ended with ${c} before listening\n${said}`)));
    });
    const health = (await (await fetch(`${at}/healthz`)).json()) as { version?: string };
    assert.equal(health.version, "2.0.0-app.7");
  } finally {
    child.kill("SIGTERM");
    await gone;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
