import test from "node:test";
import assert from "node:assert/strict";
import { gateResumeConsumers, wasSetAside } from "../handlers/gate-resume.ts";
import { answeredCall } from "../../../agent/src/tools/short-result.ts";
import { SET_ASIDE_CODE, SET_ASIDE_WORDS } from "../../../lib/set-aside.ts";

test("a snooze with a time is not a set aside, and a waiting turn is told set aside, not declined", async () => {
  const ctx = { db: { all: () => [] }, log: { warn: () => undefined } } as never;
  const run = gateResumeConsumers["engine.set_aside"].run;
  assert.deepEqual(await run(ctx, { name: "task.snoozed", payload: { taskId: "tsk_a" } }), { skipped: "not_set_aside" });
  assert.equal(wasSetAside("tsk_a"), false);
  const said = answeredCall({ toolName: "mail_send", approved: false, result: { ok: false, content: { code: SET_ASIDE_CODE, message: SET_ASIDE_WORDS } } });
  assert.match(said, /was set aside/);
  assert.doesNotMatch(said, /declined|go around/);
});
