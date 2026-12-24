// The Talk sweep on a booted host (P-L59): the periodic job runs as the host's own service, so its charge for a session the page never closed goes through the real engine.spend.record_tool and is a cost row
// at the 60-minute cap, carrying the person the session was for. A unit test with a faked ctx cannot show the periodic ctx is accepted; this one does.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { boot, one, seededDirFrom } from "./daemon-boot-rig.ts";

const seededDir = seededDirFrom(bootCore);

test("the talk sweep runs as the server and records a closed session's cost through the real record_tool", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    assert.ok(d.hooks!.periodic.some((p) => p.name === "talk.sweep_sessions"), "the talk module schedules its sweep");
    const started = Date.now() - 2 * 3_600_000;
    d.db!.run(
      'INSERT INTO talk_session ("id", "person", "provider", "source", "threadId", "startedAt", "endedAt") VALUES (?, ?, ?, ?, ?, ?, NULL)',
      "b_sweep_1",
      "usr_olivia",
      "deepgram",
      "own",
      null,
      started,
    );
    await d.hooks!.runPeriodic("talk.sweep_sessions");
    const cost = one(d, "SELECT tool, cost_micros, provider_key, person_id, estimated FROM engine_tool_cost WHERE provider_key = 'talk:b_sweep_1'");
    assert.deepEqual({ ...cost }, { tool: "talk:deepgram", cost_micros: 289_980, provider_key: "talk:b_sweep_1", person_id: "usr_olivia", estimated: 1 });
    assert.equal(one(d, `SELECT "endedAt" AS e FROM talk_session WHERE "id" = 'b_sweep_1'`)["e"], started + 3_600_000);
    await d.hooks!.runPeriodic("talk.sweep_sessions"); // nothing is billed twice
    assert.equal(one(d, "SELECT COUNT(*) AS n FROM engine_tool_cost WHERE provider_key = 'talk:b_sweep_1'")["n"], 1);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
