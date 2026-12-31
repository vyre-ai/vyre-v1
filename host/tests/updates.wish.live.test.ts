// The daemon gives the updates seam its data folder: a booted server with no vyre-server shows what the server machine answered there.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";

test("updates live: a server with no vyre-server reads the machine answer from its data folder", async () => {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-wish-live-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  fs.writeFileSync(
    path.join(dir, "updates-answer"),
    `state=done channel=stable version=1.2.3 chosen=0 press=0 at=${Math.floor(Date.now() / 1000)}\n`,
  );
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({ os: "linux", hostname: "wish-live", free: 80e9, commands: {} }),
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
  try {
    const post = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
        body: JSON.stringify(input),
      });
      const body = (await r.json()) as { data?: unknown };
      assert.equal(r.status, 200, JSON.stringify(body));
      return body.data;
    };
    assert.deepEqual(await post("updates.status", {}), { current: "1.2.3", channel: "stable", server: "done" });
    await post("updates.channel_set", { channel: "beta" });
    assert.equal(fs.readFileSync(path.join(dir, "updates-wish"), "utf8"), "channel=beta chosen=1 press=0\n");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
