// A waiting message still goes out when the server is back, though the chat's read answer did not change.
import assert from "node:assert/strict";
import test from "node:test";
import { keep, keepIn, unsent } from "../outbox.ts";
import type { SurfaceCtx } from "../surface.ts";
import { createSampleData } from "./sample.ts";
import { boot, settle } from "./test-boot.ts";

const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test("a waiting message goes out when the chat's read answers again after the server was away, though nothing changed", async () => {
  const probe = await boot();
  const me = probe.room.state.me;
  const thread = probe.room.state.view?.thread.id ?? "";
  const now = probe.room.state.now;
  probe.room.destroy();
  assert.ok(me && thread);

  keepIn(disk());
  keep({ key: "k1", me, thread, text: "Call them on Monday", at: now, offline: true });

  const sample = createSampleData();
  let deliver: ((v: unknown) => void) | undefined;
  let asked: { q: string; input: unknown } | undefined;
  let down = true;
  const sent: { text?: string }[] = [];
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    watch: (q, input, on) => {
      if (q === "room.thread") {
        asked = { q, input };
        deliver = on;
      }
      return sample.data.watch(q, input, on);
    },
    act: (a, i) => {
      if (a === "room.send") {
        if (down) return Promise.reject(new TypeError("Failed to fetch"));
        sent.push(i as { text?: string });
      }
      return sample.data.act(a, i);
    },
  };
  const { room } = await boot({ data });
  await settle();
  assert.equal(sent.length, 0, "the server was away");
  assert.equal(unsent(thread, me).length, 1, "the message still waits");
  assert.ok(asked && deliver, "the room watches the chat");

  // the server answers the same chat again, with the same value as before
  down = false;
  const same = await sample.data.get(asked.q, asked.input);
  deliver(same);
  await settle();

  assert.equal(sent.length, 1, "the waiting message went out when the server answered");
  assert.equal(sent[0]?.text, "Call them on Monday");
  assert.equal(unsent(thread, me).length, 0);
  room.destroy();
});
