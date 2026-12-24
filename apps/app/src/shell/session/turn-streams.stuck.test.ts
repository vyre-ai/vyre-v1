// The chat room hears every turn end, once, and nothing after it: a late word would be taken for a new answer that never ends, with a stop button that stays.
import assert from "node:assert/strict";
import test from "node:test";
import { createTurnStreams } from "./turn-streams.ts";
import { openTurnsStream } from "../../../../../ui/src/v2/provider/turns.ts";

function room() {
  const timers: (() => void)[] = [];
  const src = createTurnStreams({ setTimer: (fn) => (timers.push(fn), fn), clearTimer: (h) => void (timers.includes(h as () => void) && timers.splice(timers.indexOf(h as () => void), 1)) });
  const frames: { type: string; turnId?: string; text?: string }[] = [];
  openTurnsStream(src, "th", { frame: (f) => frames.push(f as (typeof frames)[number]), state: () => undefined });
  const say = (kind: string, more: Record<string, unknown> = {}): void => src.onFrame({ t: "turn", turn: "t1", delta: { threadId: "th", agentId: "agt_a", kind, ...more } });
  /** Lets every waiting beat of the word-by-word typing happen. */
  const run = (): void => {
    for (let i = 0; i < 500 && timers.length; i++) timers.shift()!();
  };
  return { src, frames, say, run };
}

test("words still being typed out when the turn ends do not start it again", () => {
  const { src, frames, say, run } = room();
  say("start");
  say("delta", { text: "Got it. I will draft the email to all the clinics and send you a copy before anything goes out.", at: 0 });
  say("end", { state: "done" });
  say("final", { messageId: "msg_1" });
  run();
  // anything else happening in the chat makes the stream look at every turn again
  src.onFrame({ t: "turn", turn: "t2", delta: { threadId: "th", agentId: "agt_a", kind: "start" } });
  run();
  const types = frames.filter((f) => f.turnId === "t1").map((f) => f.type);
  assert.equal(types.filter((t) => t === "end").length, 1);
  assert.deepEqual(types.slice(types.indexOf("end") + 1), []);
});

test("a turn that is dropped with no end, a lost link, is ended for the room", () => {
  const { src, frames, say } = room();
  say("start");
  say("delta", { text: "Got it.", at: 0 });
  src.reset();
  assert.equal(frames.at(-1)?.type, "end");
});
