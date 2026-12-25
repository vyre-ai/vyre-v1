// A chat nobody has written in yet (a new agent's) opens with the cursor in the message box.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { createTestClock } from "../clock.ts";
import type { ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";

async function opened(empty: boolean): Promise<string | null> {
  const sample = createSampleData();
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (name, input) => {
      const v = await sample.data.get(name, input);
      return empty && name === "room.thread" ? { ...(v as ThreadView), messages: [] } : v;
    },
  };
  const clock = createTestClock();
  const room = createRoom(
    {
      view: "room",
      id: "calls",
      theme: "light",
      data,
      now: clock.now,
      later: clock.later,
      onAction: () => undefined,
      onOpen: () => undefined,
    },
    () => undefined,
  );
  await room.ready;
  const got = room.takeFocus();
  room.destroy();
  return got;
}

test("an empty chat takes the cursor", async () => {
  assert.equal(await opened(true), "field");
});

test("a chat with words in it leaves the cursor where it was", async () => {
  assert.equal(await opened(false), null);
});
