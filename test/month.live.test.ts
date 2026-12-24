// A month in an hour, and quicker: the real server lives through 30 days of work for four agents while it is killed, stays away for three days, and its
// AI plans run full, first one and then all. Nothing may be lost and everybody carries on where they were. Each number is another month; the same number is the same month again.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { seededDir } from "./memory-live-kit.ts";
import { playMonth } from "./support/month-play.ts";

const list = (v: string): number[] => v.split(" ").filter(Boolean).map(Number);
const months = list(process.env["VYRE_MONTHS"] ?? "2 4");
// a busy build box gives every file more time (scripts/test-run.mjs), so the month gets it too
const times = Math.min(4, Math.max(1, Number(process.env["VYRE_TEST_CAP_TIMES"]) || 1));

describe("a month of work", { concurrency: true }, () => {
  for (const seed of months)
    test(`month ${seed}: nothing is lost and every agent carries on`, { timeout: 110_000 * times }, async () => {
      const { log, faults } = await playMonth(seededDir(), seed);
      assert.deepEqual(faults, [], `${faults.join("\n")}\n\nwhat happened:\n${log.join("\n")}`);
    });
});
