// A job typed on Home that has not sent yet, and a line after it: a stop far behind a thanks makes the job ask first, a greeting leaves it its order. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { home, meanwhile } from "./support/home-job.ts";
import type { Home } from "./support/home-job.ts";

const TAKEN_BACK: [string, (h: Home) => Promise<unknown>][] = [
  ["the person says thanks, and far behind it not to send it", (h) => h.type(`Thanks${"!".repeat(500)} Do not send it`)],
];
for (const [what, then] of TAKEN_BACK)
  test(`a job that has not sent yet asks first once ${what}`, async () => {
    const h = await home();
    try {
      await meanwhile(h, "Message Noah: first words", () => then(h));
      assert.deepEqual(h.got(["first words"]), []);
      assert.equal(await h.held(), 1);
    } finally {
      await h.d.stop();
    }
  });

const LEFT_ALONE: [string, (h: Home) => Promise<unknown>][] = [
  ["a greeting typed on Home", (h) => h.type("Good morning")],
];
for (const [what, then] of LEFT_ALONE)
  test(`${what} leaves the job its order`, async () => {
    const h = await home();
    try {
      await meanwhile(h, "Message Noah: first words", () => then(h));
      assert.deepEqual(h.got(["first words"]), ["first words"]);
      assert.equal(await h.held(), 0);
    } finally {
      await h.d.stop();
    }
  });
