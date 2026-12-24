import test from "node:test";
import assert from "node:assert/strict";
import { createReplies } from "./replies.ts";

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

test("only agents' new replies are asked for, one at a time, after the voice that is playing", async () => {
  const asked: string[] = [];
  let playing = 1;
  const timers: Array<() => void> = [];
  const r = createReplies({ read: async (id) => void asked.push(id), playing: () => playing, later: (_ms, fn) => timers.push(fn) });
  r.see([{ id: "m1", agent: true, who: "a", text: "old" }]);
  r.see([{ id: "m1", agent: true, who: "a", text: "old" }, { id: "m2", agent: false, who: "p", text: "me" }, { id: "m3", agent: true, who: "a", text: "new" }]);
  await tick();
  assert.deepEqual(asked, []);
  playing = 0;
  timers.shift()!();
  await tick();
  assert.deepEqual(asked, ["m3"]);
  r.stop();
  r.see([{ id: "m4", agent: true, who: "a", text: "later" }]);
  await tick();
  assert.deepEqual(asked, ["m3"]);
});
