// The same stuck-key listing and release through the db worker the host really uses (LogClient), not only the table.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LogClient } from "../src/log/index.ts";

/** What a refused call throws: the door's error envelope, or an idempotency error's own code. */
type Err = { code?: string; error?: { code?: string; details?: { reason?: string; cap?: string } } };

test("through the log client: a call cut off after it began is listed as started, refused on a repeat, and freed by a person's release", async () => {
  const log = await LogClient.open({ path: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-keys-")), "events.db"), space: "sp_1" });
  try {
    const idem = log.idempotency();
    await assert.rejects(idem.once("agt_a", "mail.send", "k1", { to: "x" }, async (began) => (began(), Promise.reject(new Error("socket closed after the body")))));
    const now = Date.now();
    const stuck = await idem.started(now);
    assert.equal(stuck.length, 1);
    assert.deepEqual([stuck[0]?.principal, stuck[0]?.cap], ["agt_a", "mail.send"]);
    await assert.rejects(idem.once("agt_a", "mail.send", "k1", { to: "x" }, async () => ({ sent: true })), (e: Err) => e.code === "may_have_run");
    assert.equal(await idem.clearStarted(stuck[0]!.key), true);
    assert.deepEqual(await idem.started(now), []);
    assert.deepEqual(await idem.once("agt_a", "mail.send", "k1", { to: "x" }, async () => ({ sent: true })), { sent: true }, "after a person freed it, the same call runs");
  } finally {
    await log.close();
  }
});
