// The played month (month.live.test.ts), and in the middle of it somebody who made an agent for the team leaves the company.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { seededDir } from "../memory-live-kit.ts";
import { playMonth } from "./month-play.ts";

// a busy build box gives every file more time (scripts/test-run.mjs), so the month gets it too
const times = Math.min(4, Math.max(1, Number(process.env["VYRE_TEST_CAP_TIMES"]) || 1));

/** Odd months: they leave while every plan is full; even ones: on a day the server dies right after. */
export const monthsLeaving = (months: readonly number[]): void =>
  void describe("a month of work in which somebody leaves", { concurrency: true }, () => {
    for (const [seed, back] of months.flatMap((n) => [[n, 0] as const, [n, 2] as const]))
      test(
        `month ${seed} with somebody who leaves, the owner signs in again ${back ? `${back} days` : "right"} after a restart: their work goes on with the owner, nothing of theirs runs, and no paid key without a yes`,
        { timeout: 110_000 * times },
        async () => {
          const { log, faults } = await playMonth(seededDir(), seed, 2, true, back);
          assert.deepEqual(faults, [], `${faults.join("\n")}\n\nwhat happened:\n${log.join("\n")}`);
        },
      );
  });
