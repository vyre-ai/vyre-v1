// Read aloud on a message in the new chat. A fake speaker and a fake server; nothing leaves the test and nothing is bought.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { createRoom } from "./room.ts";
import { createTestClock } from "../clock.ts";
import { findAll } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { settle } from "./test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";
import { toBase64 } from "../../../../lib/speech.ts";

async function boot(o: { voice?: boolean; refused?: string } = {}) {
  const sample = createSampleData();
  const clock = createTestClock();
  const asked: { messageId: string; seq: number; part: number }[] = [];
  let playing = 0;
  let cuts = 0;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: (q, i) => (q === "room.speaks" ? Promise.resolve(o.voice !== false) : sample.data.get(q, i)),
    act: (a, i) => {
      if (a !== "room.read_aloud") return sample.data.act(a, i);
      asked.push(i as never);
      if (o.refused) return Promise.reject({ sentence: o.refused });
      return Promise.resolve({ part: 0, parts: 1, audio: toBase64(new Uint8Array(3200)), cut: false });
    },
  };
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {}, undefined, () => ({ play: () => void playing++, cut: () => void (cuts++, (playing = 0)), playing: () => playing, close: async () => {} }));
  await room.ready;
  await settle();
  const buttons = (label: string): VNode[] => findAll(room.tree(), (v: VNode) => v.tag === "button" && v.attrs?.["aria-label"] === label);
  const press = async (b: VNode): Promise<void> => {
    room.act(b.act as string, b.data ?? {});
    await settle();
  };
  return { room, asked, buttons, press, cuts: () => cuts };
}

test("with no voice set up no message offers Read aloud", async () => {
  const { buttons } = await boot({ voice: false });
  assert.equal(buttons("Read aloud").length, 0);
});

test("Read aloud asks for that message, and pressed again it stops", async () => {
  const { asked, buttons, press, cuts } = await boot();
  const first = buttons("Read aloud")[0] as VNode;
  assert.ok(first, "a message offers it");
  await press(first);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]?.messageId, first.data?.["id"]);
  assert.equal(typeof asked[0]?.seq, "number");
  const stop = buttons("Stop reading");
  assert.equal(stop.length, 1);
  await press(stop[0] as VNode);
  assert.equal(buttons("Stop reading").length, 0);
  assert.equal(cuts(), 1);
  assert.equal(asked.length, 1, "nothing more is bought");
});

test("a refusal says why in the words of the server and reads nothing", async () => {
  const { room, buttons, press } = await boot({ refused: "The Space has used its AI budget for this month." });
  await press(buttons("Read aloud")[0] as VNode);
  assert.equal(buttons("Stop reading").length, 0);
  assert.match(JSON.stringify(room.tree()), /used its AI budget/);
});
