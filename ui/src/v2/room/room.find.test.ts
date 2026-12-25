// Find in this chat: the whole chat is read, not only the newest messages the room shows, and the bar goes away again.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { boot, q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import { spans } from "./mark.ts";
import type { Message, ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";

const said = (id: string, text: string): Message => ({ k: "m", id, by: "mira", text, at: "09:00", day: "Monday" }) as Message;

/** The sample, with two pages of older messages behind the chat that opens. */
function longChat(fail = false): { data: SurfaceCtx["data"]; asked: number[] } {
  const sample = createSampleData();
  const asked: number[] = [];
  const data = {
    ...sample.data,
    get: async (name: string, input: Record<string, unknown>) => {
      if (name === "room.older") {
        const before = Number(input["before"]);
        asked.push(before);
        if (fail && before === 100) throw new Error("gone");
        return before === 200 ? { messages: [said("old-2", "the second page")], before: 100 } : { messages: [said("old-1", "the very first words")], before: null };
      }
      const out = await sample.data.get(name as "room.thread", input as { thread: string });
      return name === "room.thread" ? { ...(out as ThreadView), older: 200 } : out;
    },
  } as unknown as SurfaceCtx["data"];
  return { data, asked };
}

test("opening find reads back to the start of the chat and draws it, oldest first; closing keeps what was read", async () => {
  const { data, asked } = longChat();
  const { room } = await boot({ data });
  const shown = () => textOf(q(room, "rm-conv")[0]!);
  assert.doesNotMatch(shown(), /the very first words/);
  await room.act("findopen");
  await settle();
  assert.deepEqual(asked, [200, 100]);
  assert.match(shown(), /the very first words[\s\S]*the second page/);
  assert.equal(q(room, "rm-find").length, 1);
  assert.equal(room.key("seek", "Escape"), true);
  assert.equal(q(room, "rm-find").length, 0);
  assert.match(shown(), /the very first words/, "what was found can still be read and scrolled to");
});

test("when older messages can not be read the bar says so, and what was read is still drawn", async () => {
  const { data } = longChat(true);
  const { room } = await boot({ data });
  await room.act("findopen");
  await settle();
  assert.equal(room.state.find?.failed, true);
  assert.equal(room.state.find?.loading, false);
  assert.match(textOf(q(room, "rm-conv")[0]!), /the second page/);
});

test("words are found whatever their capitals, also where they run across a link or bold", () => {
  assert.deepEqual(spans(["See the Price", " list"], "price list"), [{ from: [0, 8], to: [1, 5] }]);
  assert.equal(spans(["aaaa"], "aa").length, 2);
  assert.deepEqual(spans(["anything"], "   "), []);
});

/** A long chat whose older page can change under the room, as when somebody deletes or rewords an old message. */
function changing(): { data: SurfaceCtx["data"]; old: Message[]; change(): void } {
  const { data: base } = longChat();
  const old = [said("old-1", "the very first words"), said("old-2", "a secret number")];
  let told: ((v: unknown) => void) | undefined;
  let newest: unknown;
  const data = {
    ...base,
    get: async (name: string, input: Record<string, unknown>) => {
      if (name === "room.older") return { messages: [...old], before: null };
      const out = await base.get(name as "room.thread", input as { thread: string });
      if (name === "room.thread") newest = out;
      return out;
    },
    watch: (name: string, input: unknown, on: (v: unknown) => void) => {
      if (name === "room.thread") told = on;
      return () => {};
    },
  } as unknown as SurfaceCtx["data"];
  // the newest messages read the same: the change is further back
  return { data, old, change: () => told?.(newest) };
}

test("an old message that is deleted or reworded after a search does not stay as it was", async () => {
  const chat = changing();
  const { room } = await boot({ data: chat.data });
  const shown = () => textOf(q(room, "rm-conv")[0]!);
  await room.act("findopen");
  await settle();
  room.key("seek", "Escape");
  assert.match(shown(), /a secret number/);
  chat.old.splice(1, 1);
  chat.old[0] = said("old-1", "other words now");
  chat.change();
  await settle();
  assert.doesNotMatch(shown(), /a secret number|the very first words/);
  assert.match(shown(), /other words now/);
});

test("an old message found by search takes a press like any other", async () => {
  const chat = changing();
  const { room } = await boot({ data: chat.data });
  await room.act("findopen");
  await settle();
  await room.act("reply", { id: "old-2" });
  assert.equal(room.state.msg?.quote?.id, "old-2");
});
