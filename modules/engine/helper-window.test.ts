// A helper folds its memory sooner than a chat a person is in (58).
import test from "node:test";
import assert from "node:assert/strict";
import { HELPER_WINDOW, withHelperWindow } from "./session.ts";

const spec = { argv: ["claude"], env: { KEEP: "1" }, cwd: "/w" };
const who = { person: "usr_1", threadId: "thr_1" };
const chatOf = (kind: string | undefined) => async () => ({ thread: kind === undefined ? undefined : { kind } });

test("a helper gets the lower limit and keeps the rest of its environment", async () => {
  const got = await withHelperWindow(chatOf("helper"), spec, who);
  assert.deepEqual(got.env, { KEEP: "1", CLAUDE_CODE_AUTO_COMPACT_WINDOW: HELPER_WINDOW });
});

test("a chat a person is in, another program, and a chat that cannot be read are left as they are", async () => {
  assert.equal(await withHelperWindow(chatOf("chat"), spec, who), spec);
  assert.equal(await withHelperWindow(chatOf(undefined), spec, who), spec);
  const codex = { ...spec, argv: ["codex"] };
  assert.equal(await withHelperWindow(chatOf("helper"), codex, who), codex);
  assert.equal(await withHelperWindow(async () => { throw new Error("not yours"); }, spec, who), spec);
});

test("a one-off job of Vyre's own is not a chat: nothing is asked, so no call is refused", async () => {
  let asked = 0;
  const got = await withHelperWindow(async () => { asked++; return {}; }, spec, { ...who, threadId: "oneshot_1" });
  assert.equal(got, spec);
  assert.equal(asked, 0);
});
