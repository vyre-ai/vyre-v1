// What the server says of a project thread decides its row: put away, and whether it can be put away at all.
import test from "node:test";
import assert from "node:assert/strict";
import { projectThreadOf } from "./live.ts";

const row = (extra: Record<string, unknown>) => projectThreadOf({ threadId: "thr_1", kind: "chat", title: "Prices", agents: [], createdAt: 1, ...extra } as unknown as Parameters<typeof projectThreadOf>[0]);

test("a thread the person archived comes marked, so it stays under Archived after a reload", () => {
  assert.equal(row({ archived: true }).archived, true);
  assert.equal(row({}).archived, undefined);
});

test("a thread under a message has no Archive: the server refuses it", () => {
  assert.equal(row({}).fixed, undefined);
  assert.equal(row({ kind: "ask" }).fixed, undefined);
  assert.equal(row({ kind: "thread", parentThreadId: "thr_0", parentMessageId: "msg_1" }).fixed, true);
  assert.equal(row({ parentThreadId: "thr_0" }).fixed, true);
});
