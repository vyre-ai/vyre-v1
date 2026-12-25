import test from "node:test";
import assert from "node:assert/strict";
import { createTurnStreams } from "./turn-streams.ts";
import { openTurnsStream } from "../../../../../ui/src/v2/provider/turns.ts";

const f = (kind: string, more: Record<string, unknown> = {}) => ({ t: "turn", turn: "trn_1", delta: { threadId: "thr_a", agentId: "agt_x", kind, ...more } });

function open() {
  const reg = createTurnStreams({ setTimer: () => 0, clearTimer: () => undefined });
  const got: { type: string; messageId?: string | null }[] = [];
  openTurnsStream(reg, "thr_a", { frame: (x) => got.push(x as (typeof got)[number]), state: () => undefined });
  reg.onFrame(f("start"));
  reg.onFrame(f("delta", { text: "Zebra yes.", at: 0 }));
  return { reg, ends: () => got.filter((x) => x.type === "end") };
}

test("a turn is told as ended only once its saved message is named", () => {
  const { reg, ends } = open();
  reg.onFrame(f("end", { state: "done" }));
  assert.equal(ends().length, 0);
  reg.onFrame(f("final", { messageId: "msg_1" }));
  assert.deepEqual(ends().map((x) => x.messageId), ["msg_1"]);
});

test("a turn that made no message is told as ended with none", () => {
  const { reg, ends } = open();
  reg.onFrame(f("end", { state: "cancelled" }));
  reg.onFrame(f("final", { messageId: null }));
  assert.deepEqual(ends().map((x) => x.messageId), [null]);
});
