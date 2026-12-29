// A recording somebody forgot must not run for days and fill the disk: the minute job stops it at the limit and keeps it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, INTAKE } from "../fixtures/harness.ts";
import { provision, takeOver } from "../handlers/lifecycle.ts";
import { recordStart } from "../handlers/record.ts";
import { periodic } from "../impl.ts";

const MIN = 60_000;

test("a recording left running is stopped and kept after an hour, and the timeline says why", async () => {
  const h = harness();
  const id = (await provision(h.ctx, { agentId: INTAKE, idempotencyKey: "k" })).computer.computerId;
  await takeOver(h.ctx, { computerId: id });
  await recordStart(h.ctx, { computerId: id });
  const state = () => h.rows("SELECT state FROM computers_recordings")[0]?.["state"];

  h.advance(59 * MIN);
  await periodic["computers.idle"].run(h.ctx);
  assert.equal(state(), "recording", "under the limit it goes on");

  h.advance(2 * MIN);
  await periodic["computers.idle"].run(h.ctx);
  assert.equal(state(), "saved");
  assert.equal(h.rows("SELECT recording_id FROM computers_computers")[0]?.["recording_id"], null);
  assert.equal(h.fake.computers.get(id)!.saved.length, 1);
  assert.match(String(h.rows("SELECT caption FROM computers_timeline ORDER BY idx").at(-1)?.["caption"]), /stopped at the limit/);
});
