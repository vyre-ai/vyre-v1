// How full a chat is: nothing until 70%, then a ring on the model button, and Compact behind it.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { SurfaceCtx } from "../surface.ts";
import { boot, q, settle } from "./test-boot.ts";

async function withFull(pct: number | null) {
  const sample = createSampleData();
  const acted: unknown[] = [];
  let now = pct;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (name, i) => (name === "room.full" ? (now === null ? null : { pct: now }) : sample.data.get(name, i)),
    act: async (a, i) => (a === "room.compact" ? (acted.push(i), (now = 7), { ok: true }) : sample.data.act(a, i)),
  };
  const booted = await boot({ data });
  await settle();
  const model = (): VNode => findAll(booted.room.tree(), (v) => v.act === "pop" && v.data?.["kind"] === "model")[0] as VNode;
  return { ...booted, acted, model };
}

test("under 70% the box says nothing about it", async () => {
  const { room, model } = await withFull(69);
  assert.equal(hasCls(model(), "full"), false);
  await room.act("pop", { kind: "model" });
  assert.equal(q(room, "rm-full").length, 0);
});

test("from 70% the model button wears a ring and says how full", async () => {
  const { room, model } = await withFull(82);
  assert.equal(hasCls(model(), "full"), true);
  assert.equal(model().attrs?.["aria-label"], "Model, this chat is 82% full");
  await room.act("pop", { kind: "model" });
  assert.match(textOf(q(room, "rm-full")[0] as VNode), /This chat is 82% full/);
});

test("Compact keeps what was named, and the ring goes when there is room again", async () => {
  const { room, acted, model } = await withFull(82);
  await room.act("pop", { kind: "model" });
  room.input("own:keep:v3", "  the lease questions ");
  await room.act("compact");
  await settle();
  assert.deepEqual(acted, [{ thread: "v3", agent: room.state.composer?.lead, keep: "the lease questions" }]);
  assert.equal(hasCls(model(), "full"), false);
  assert.equal(q(room, "rm-pop").length, 0);
});

test("Compact is in the / list, at any fullness, when nothing is running", async () => {
  const { room } = await withFull(20);
  assert.ok(room.actions().some((a) => a.name === "Compact"));
});

test("a Compact that is refused says why", async () => {
  const sample = createSampleData();
  const data: SurfaceCtx["data"] = { ...sample.data, act: async (a, i) => (a === "room.compact" ? Promise.reject({ sentence: "There is nothing to compact yet." }) : sample.data.act(a, i)) };
  const { room } = await boot({ data });
  await room.act("compact");
  assert.match(textOf(q(room, "rm-notice")[0] as VNode), /nothing to compact/);
});

test("while a chat is being compacted it says so, and a second press asks for nothing", async () => {
  const sample = createSampleData();
  let asked = 0;
  let done = (): void => {};
  const held = new Promise<{ ok: true }>((res) => (done = () => res({ ok: true })));
  const data: SurfaceCtx["data"] = { ...sample.data, act: async (a, i) => (a === "room.compact" ? (asked++, held) : sample.data.act(a, i)) };
  const { room } = await boot({ data });
  await settle();
  void room.act("compact");
  void room.act("compact");
  await settle();
  assert.equal(asked, 1);
  assert.match(textOf(q(room, "rm-compacting")[0] as VNode), /Compacting this chat/);
  done();
  await settle();
  assert.equal(q(room, "rm-compacting").length, 0);
});
