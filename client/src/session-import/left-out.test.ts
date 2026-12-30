import test from "node:test";
import assert from "node:assert/strict";
import { leftOutSentences } from "./left-out.ts";

test("what did not come in is said with its dates, in words a person reads", () => {
  assert.deepEqual(
    leftOutSentences([
      { reason: "oldest", count: 9510, from: "2026-11-01T08:00:00.000Z", to: "2026-12-03T09:00:00.000Z" },
      { reason: "oldest", to: "2026-12-03T09:00:00.000Z" },
      { reason: "long_line", count: 1, from: "2026-12-03T01:00:00.000Z", to: "2026-12-03T02:00:00.000Z" },
      { reason: "packed_limit" },
      { reason: "side_work", count: 3 },
    ]),
    [
      "9,510 older messages from 1 Nov 2026 to 3 Dec 2026 did not come in.",
      "Older messages up to 3 Dec 2026 did not come in.",
      "1 very long message on 3 Dec 2026 did not come in.",
      "Part of a packed file did not come in: it is too large once unpacked.",
      "3 messages from its helpers did not come in.",
    ],
  );
  assert.deepEqual(leftOutSentences(undefined), []);
});
