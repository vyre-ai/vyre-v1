// On a weak line a message stays visible as "Sending" and survives a reload of the page.
import assert from "node:assert/strict";
import test from "node:test";
import { keepIn, onArrived } from "../outbox.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, textOf, type VNode } from "./vnode.ts";
import { boot, settle } from "./test-boot.ts";

const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const sending = (tree: VNode): number => findAll(tree, (v) => v.attrs?.["aria-label"] === "Sending").length;
const count = (all: string, words: string): number => all.split(words).length - 1;

test("while the server has not answered it shows as Sending, and after a reload it goes out again with the same key", async () => {
  keepIn(disk());
  const sample = createSampleData();
  const keys: string[] = [];
  const stuck: SurfaceCtx["data"] = {
    ...sample.data,
    act: (a, i) => {
      if (a !== "room.send") return sample.data.act(a, i);
      keys.push((i as { key: string }).key);
      return new Promise(() => undefined);
    },
  };
  const first = await boot({ data: stuck });
  first.room.input("field", "Call them on Monday");
  void first.room.act("send");
  await settle();
  assert.equal(count(textOf(first.room.tree()), "Call them on Monday"), 1);
  assert.equal(sending(first.room.tree()), 1);

  // the page is loaded again: what was on its way is gone, what was written down is not
  const kept = disk();
  kept.setItem("vyre.unsent", JSON.stringify([{ key: keys[0], me: first.room.state.me, thread: first.room.state.view?.thread.id, text: "Call them on Monday", at: first.room.state.now }]));
  keepIn(kept);
  const again = await boot({
    data: {
      ...sample.data,
      act: (a, i) => {
        if (a === "room.send") keys.push((i as { key: string }).key);
        return sample.data.act(a, i);
      },
    },
  });
  await settle();
  assert.equal(keys.length, 2);
  assert.equal(keys[1], keys[0]);
  assert.equal(count(textOf(again.room.tree()), "Call them on Monday"), 1);
  assert.equal(sending(again.room.tree()), 0);
});

test("a browser that cannot keep it leaves the words in the box until the server has them, and a second press sends nothing twice", async () => {
  keepIn({ getItem: () => null, setItem: () => { throw new Error("full"); } });
  const sample = createSampleData();
  const sent: unknown[] = [];
  let answer = (): void => undefined;
  const slow: SurfaceCtx["data"] = {
    ...sample.data,
    act: (a, i) => (a !== "room.send" ? sample.data.act(a, i) : (sent.push(i), new Promise<void>((r) => (answer = r)).then(() => sample.data.act(a, i)))),
  };
  const { room } = await boot({ data: slow });
  room.input("field", "Call them on Monday");
  void room.act("send");
  await settle();
  assert.equal(room.state.draft, "Call them on Monday");
  assert.match(textOf(room.tree()), /can\u2019t keep/);
  void room.act("send");
  await settle();
  assert.equal(sent.length, 1);
  answer();
  await settle();
  assert.equal(room.state.draft, "");
  assert.doesNotMatch(textOf(room.tree()), /can\u2019t keep/);
});

test("words that failed on Home and are sent from the chat tell Home when they arrive", async () => {
  const kept = disk();
  keepIn(kept);
  const first = await boot();
  const thread = first.room.state.view?.thread.id;
  kept.setItem("vyre.unsent", JSON.stringify([{ key: "home-try", me: first.room.state.me, thread, from: "", text: "Call them", at: first.room.state.now, held: true }]));
  const heard: unknown[] = [];
  const unhear = onArrived((e) => heard.push([e.key, e.from]));
  first.room.input("field", "Call them");
  await first.room.act("send");
  unhear();
  assert.deepEqual(heard, [["home-try", ""]]);
});
