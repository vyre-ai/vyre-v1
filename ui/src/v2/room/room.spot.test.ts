// A search result that opens a chat names the message it found: the chat reads back to it, keeps it marked for a moment, then lets go.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { boot, q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import type { Message, ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";
import { createRoom } from "./room.ts";
import { createTestClock } from "../clock.ts";

const said = (id: string, text: string): Message => ({ k: "m", id, by: "mira", text, at: "09:00", day: "Monday" }) as Message;

/** The sample, with two pages of older messages behind the chat that opens. */
function longChat(): { data: SurfaceCtx["data"]; asked: number[] } {
  const sample = createSampleData();
  const asked: number[] = [];
  const data = {
    ...sample.data,
    get: async (name: string, input: Record<string, unknown>) => {
      if (name === "room.older") {
        const before = Number(input["before"]);
        asked.push(before);
        return before === 200 ? { messages: [said("old-2", "the second page")], before: 100 } : { messages: [said("old-1", "the very first words")], before: null };
      }
      const out = await sample.data.get(name as "room.thread", input as { thread: string });
      return name === "room.thread" ? { ...(out as ThreadView), older: 200 } : out;
    },
  } as unknown as SurfaceCtx["data"];
  return { data, asked };
}

test("a message far back is read for, drawn and held as the one to mark; the mark is let go after a moment", async () => {
  const { data, asked } = longChat();
  const { room, clock } = await boot({ data });
  room.spot({ at: "old-2", q: "second page" });
  await settle();
  assert.deepEqual(asked, [200], "read only as far back as the message");
  assert.match(textOf(q(room, "rm-conv")[0]!), /the second page/);
  assert.equal(room.state.spot?.at, "old-2");
  assert.equal(room.state.spot?.ready, true);
  clock.advance(4000);
  assert.equal(room.state.spot, null);
});

test("asked while the chat is still opening, it waits for the chat", async () => {
  const { data } = longChat();
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  room.spot({ at: "old-1", q: "first words" });
  await room.ready;
  await settle();
  assert.match(textOf(q(room, "rm-conv")[0]!), /the very first words/);
  assert.equal(room.state.spot?.ready, true);
});

test("a message that is gone marks nothing and leaves the chat as it was", async () => {
  const { data, asked } = longChat();
  const { room } = await boot({ data });
  room.spot({ at: "deleted", q: "words" });
  await settle();
  assert.deepEqual(asked, [200, 100]);
  assert.equal(room.state.spot, null);
});
