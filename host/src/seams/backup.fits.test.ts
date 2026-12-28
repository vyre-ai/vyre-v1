// A backup Vyre makes itself is held in memory whole: only a Space that fits on this server, as it is now, gets one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBackupHost } from "./backup.ts";
import type { BackupHostDeps } from "./backup.ts";

test("databases, their logs and files all count, against the free memory and against the longest text there can be", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-fits-"));
  const sized = (name: string, bytes: number): void => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), "");
    fs.truncateSync(path.join(root, name), bytes); // no room on the disk is used
  };
  const fits = (freeMemory: number): Promise<boolean> =>
    createBackupHost({ root, freeMemory: () => freeMemory } as unknown as BackupHostDeps).source.fits();
  try {
    assert.equal(await fits(1e9), true, "an empty Space");
    sized("events.db", 40e6);
    sized("modules.db-wal", 30e6);
    sized("blobs/ab/cd", 29e6);
    assert.equal(await fits(1e9), true);
    assert.equal(await fits(0.9e9), false, "less memory is free");
    sized("blobs/ab/ce", 2e6);
    assert.equal(await fits(1e9), false);
    assert.equal(await fits(64e9), true);
    sized("blobs/x/y", 300e6);
    assert.equal(await fits(64e9), false, "no machine can hold it as one text");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
