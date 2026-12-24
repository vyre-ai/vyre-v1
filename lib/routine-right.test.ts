import test from "node:test";
import assert from "node:assert/strict";
import { rightToHand, rightToSave } from "./routine-right.ts";

const daily = { title: "Daily", cron: "0 9 * * *", prompt: "Send it.", channelId: "chn_a", enabled: true };
const watcher = { title: "New mail", kind: "watch", watch: { on: "message", channelId: "chn_b" }, prompt: "Read it.", enabled: true };

test("stopping your own routine needs only seeing the agent, running it as it was needs using it", () => {
  for (const r of [daily, watcher]) {
    assert.equal(rightToSave({ ...r, enabled: false }, r), "view");
    assert.equal(rightToSave(r, { ...r, enabled: false }), "use");
    assert.equal(rightToSave({ ...r, enabled: undefined }, r), "use", "left out means on");
  }
  assert.equal(rightToSave({ ...daily, title: " Daily ", cron: "0  9 * * *", enabled: false }, daily), "view", "spaces change nothing");
});

test("any other difference changes the agent's work, also while switching off", () => {
  for (const change of [{ title: "Other" }, { cron: "0 10 * * *" }, { prompt: "Else." }, { channelId: "chn_z" }, { channelId: undefined }, { ...watcher, enabled: false }])
    assert.equal(rightToSave({ ...daily, enabled: false, ...change }, daily), "edit", JSON.stringify(change));
  assert.equal(rightToSave({ ...watcher, enabled: false, watch: { on: "message", channelId: "chn_z" } }, watcher), "edit");
  assert.equal(rightToSave({ ...daily, enabled: false }, null), "edit", "none of theirs");
  const york = { ...daily, tz: "America/New_York" };
  assert.equal(rightToSave({ ...daily, enabled: false }, york), "view", "no zone named keeps the one it has");
  assert.equal(rightToSave({ ...york, enabled: false }, york), "view");
  assert.equal(rightToSave({ ...york, tz: "Asia/Bangkok", enabled: false }, york), "edit", "the same hour on another clock is another time");
});

test("handing back is letting go, handing on is not", () => {
  assert.equal(rightToHand({ undo: true }), "view");
  assert.equal(rightToHand({}), "edit");
});
