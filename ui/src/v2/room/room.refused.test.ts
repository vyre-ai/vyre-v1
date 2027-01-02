// A message the server refuses stays in the box, and the room says the server's reason. One that could not reach Vyre says the connection failed.
import assert from "node:assert/strict";
import test from "node:test";
import { keepIn } from "../outbox.ts";
import { NOT_SENT } from "../send-why.ts";
import { DataError, NOT_REACHED } from "../provider/types.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";
import { boot, settle } from "./test-boot.ts";

const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const SENTENCE = "That agent does not exist.";

/** The room over the sample data, where each send meets the next of `answers`; once they run out it goes through. */
const answering = async (...answers: object[]) => {
  keepIn(disk());
  const sample = createSampleData();
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    act: (a, i) => {
      const no = a === "room.send" ? answers.shift() : undefined;
      return no ? Promise.reject(no instanceof Error ? no : Object.assign(new Error("refused"), no)) : sample.data.act(a, i);
    },
  };
  const { room } = await boot({ data });
  room.input("field", "Call them on Monday");
  return room;
};
const no = { code: "validation.not_found", sentence: SENTENCE };

for (const [how, press] of [
  ["the send button", (room: Awaited<ReturnType<typeof answering>>) => void room.act("send")],
  ["Enter", (room: Awaited<ReturnType<typeof answering>>) => void room.key("field", "Enter")],
] as const) {
  test(`a refused send with ${how} says why and keeps the words, and the sentence goes when the next one is sent`, async () => {
    const room = await answering(no);
    press(room);
    await settle();
    assert.match(textOf(room.tree()), /That agent does not exist\./);
    assert.equal(room.state.draft, "Call them on Monday");
    press(room);
    await settle();
    assert.equal(room.state.draft, "");
    assert.doesNotMatch(textOf(room.tree()), /That agent does not exist\./);
  });
}

test("a send that could not get through says it did not send, not the browser's raw sentence", async () => {
  const room = await answering(new DataError(NOT_REACHED, "network", undefined, new TypeError("Failed to fetch")));
  void room.act("send");
  await settle();
  assert.equal(room.state.draft, "Call them on Monday");
  assert.equal(room.state.notice, NOT_SENT);
});
