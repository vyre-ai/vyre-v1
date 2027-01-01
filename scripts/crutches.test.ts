import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LogSink } from "../host/src/logsink/index.ts";
import { crutchFired, takeCrutchCounts } from "../lib/crutches.ts";
// @ts-expect-error a plain script with no types of its own
import { tally } from "./crutches.mjs";
import { unstringified } from "../agent/src/tools/call.ts";

test("a patch counts when it fires, and the counts are read back from the log", () => {
  takeCrutchCounts();
  const schema = { properties: { ids: { type: "array" } } };
  unstringified(schema, { ids: ["a"] });
  assert.equal(takeCrutchCounts(), null, "a right call counts nothing");
  unstringified(schema, { ids: "[\"a\"]" });
  unstringified(schema, { ids: "[\"b\"]" });
  crutchFired("read-again");
  const taken = takeCrutchCounts();
  assert.deepEqual(taken, { "args-as-text": 2, "read-again": 1 });
  assert.equal(takeCrutchCounts(), null);
  // through the real log store, as the server writes it
  const dir = mkdtempSync(join(tmpdir(), "crutches-"));
  try {
    const sink = new LogSink({ path: join(dir, "logs.db") });
    const log = sink.logger({ space: "s" });
    log.warn("model slips patched", taken!);
    log.warn("model slips patched", taken!);
    log.warn("something else", { "args-as-text": 7 });
    sink.close();
    assert.equal(tally(join(dir, "logs.db"))["args-as-text"], 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
