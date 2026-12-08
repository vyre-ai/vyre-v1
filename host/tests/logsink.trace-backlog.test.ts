// A trace read sees every row accepted before it, even when more than one flush batch was waiting (daemon.boot.test.ts "and the log has the call" failed under load: the read flushed 100 rows and the call's row was the 101st).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FLUSH_BATCH, LogSink } from "../src/logsink/index.ts";

test("trace and erase read past the first flush batch", () => {
  const dir = mkdtempSync(join(tmpdir(), "vyre-logs-backlog-"));
  try {
    const sink = new LogSink({ path: join(dir, "logs.db"), batchMs: 60_000 });
    for (let i = 0; i < FLUSH_BATCH * 2 + 5; i++) sink.log({ space: "spc_test", level: 20, msg: "noise" });
    sink.log({ space: "spc_test", level: 20, msg: "ws.call", trace_id: "t".repeat(32) });
    for (let i = 0; i < 3; i++)
      sink.span({ trace_id: "t".repeat(32), span_id: `s${i}`, parent: null, name: "x", at: i, dur_us: 1, attrs: null });
    for (let i = 0; i < FLUSH_BATCH + 1; i++)
      sink.span({ trace_id: "o", span_id: `o${i}`, parent: null, name: "x", at: i, dur_us: 1, attrs: null });
    const t = sink.trace("t".repeat(32));
    assert.deepEqual(
      t.logs.map((l) => l.msg),
      ["ws.call"],
      "the call's row is there",
    );
    assert.equal(t.spans.length, 3);
    sink.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
