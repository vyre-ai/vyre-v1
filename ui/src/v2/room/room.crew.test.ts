// Who works under a chat: a row for each helper; a press opens its chat, its own Stop ends it, and the box's Stop ends them all.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Crew } from "./queries.ts";
import { boot, q, settle } from "./test-boot.ts";

const CREW: Crew = {
  total: 4,
  done: 1,
  working: 2,
  needs: 1,
  members: [
    { id: "h1", agent: "mira", title: "Read the contracts", state: "working", step: "Reading Harbor.pdf", chat: true },
    { id: "h2", agent: "mira", title: "Check the prices", state: "needs_you", chat: true },
    { id: "s1", agent: "mira", title: "Search the web", state: "working", chat: false },
  ],
};

async function withCrew(crew: Crew | null) {
  const sample = createSampleData();
  const acted: { a: string; i: unknown }[] = [];
  let now = crew;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (name, i) => (name === "room.crew" ? now : sample.data.get(name, i)),
    act: async (a, i) => (a === "room.crew.stop" ? (acted.push({ a, i }), (now = null), { stopped: 2 }) : sample.data.act(a, i)),
  };
  const booted = await boot({ data });
  await settle();
  return { ...booted, acted };
}

const stops = (v: VNode): VNode[] => findAll(v, (n) => n.act === "stop");

test("with nothing running under a chat there are no helper rows and no Stop on the box", async () => {
  const { room } = await withCrew(null);
  assert.equal(q(room, "wr-item").length, 0);
  assert.equal(stops(room.tree()).length, 0);
});

test("each helper is a row named by its job with what it does under it, and no line above them", async () => {
  const { room } = await withCrew(CREW);
  assert.equal(q(room, "rm-crew").length, 0);
  assert.deepEqual(q(room, "wr-name").map(textOf), ["Read the contracts", "Check the prices", "Search the web"]);
  assert.deepEqual(q(room, "wr-what").map(textOf), ["Reading Harbor.pdf", "Needs you", "Working"]);
});

test("an agent asked in to help keeps its own name", async () => {
  const { room } = await withCrew({ ...CREW, members: [{ id: "t1", agent: "otto", title: "Otto", state: "working", step: "Checking the prices", chat: true, mate: true }] });
  assert.deepEqual(q(room, "wr-name").map(textOf), ["Otto"]);
});

test("a helper with a chat of its own is stopped from its row", async () => {
  const sample = createSampleData();
  const acted: unknown[] = [];
  const data: SurfaceCtx["data"] = { ...sample.data, get: async (name, i) => (name === "room.crew" ? CREW : sample.data.get(name, i)), act: async (a, i) => (a === "room.stop" ? (acted.push(i), { ok: true }) : sample.data.act(a, i)) };
  const { room } = await boot({ data });
  await settle();
  await room.act("row-unfold", { id: "h1" });
  const stop = findAll(room.tree(), (v) => v.act === "work-stop" && !!v.cls?.includes("wr-act"))[0] as VNode;
  await room.act("work-stop", stop.data as Record<string, string>);
  assert.deepEqual(acted, [{ thread: "h1" }]);
});

test("an unfolded helper row opens that helper chat; one without a chat offers none", async () => {
  const { room, opened } = await withCrew(CREW);
  await room.act("row-unfold", { id: "s1" });
  assert.equal(findAll(room.tree(), (v) => v.act === "thread" && !!v.cls?.includes("wr-act")).length, 0);
  await room.act("row-unfold", { id: "h1" });
  const open = findAll(room.tree(), (v) => v.act === "thread" && !!v.cls?.includes("wr-act"));
  assert.deepEqual(open.map((v) => [textOf(v), v.data?.["id"]]), [["Open its chat", "h1"]]);
  await room.act("thread", { id: "h1" });
  assert.deepEqual(opened, [{ kind: "chat", id: "h1" }]);
});

test("the box's Stop stays while only helpers work, and ends them", async () => {
  const { room, acted } = await withCrew(CREW);
  assert.equal(stops(room.tree()).length, 1);
  await room.act("stop");
  await settle();
  assert.deepEqual(acted, [{ a: "room.crew.stop", i: { thread: "v3" } }]);
  assert.equal(q(room, "wr-item").length, 0);
});

test("Stop pressed and the chat changed at once: the old chat's helpers never show in the new one", async () => {
  const sample = createSampleData();
  let release: () => void = () => undefined;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    // the first chat has helpers, and they are still listed when its Stop answers
    get: async (name, i) => (name === "room.crew" ? ((i as { thread: string }).thread === "v3" ? CREW : null) : sample.data.get(name, i)),
    act: async (a, i) => (a === "room.crew.stop" ? new Promise((done) => { release = () => done({ stopped: 2 }); }) : sample.data.act(a, i)),
  };
  const { room } = await boot({ data });
  await settle();
  assert.equal(q(room, "wr-item").length, 3);
  const stopping = room.act("stop");
  await room.act("thread", { id: "replies" });
  await settle();
  release();
  await stopping;
  await settle();
  assert.equal(q(room, "wr-item").length, 0);
});
