// Who works under a chat: faces and one line above the box, a press opens that helper chat, Stop ends them.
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

test("with nothing running under a chat there is no line", async () => {
  const { room } = await withCrew(null);
  assert.equal(q(room, "rm-crew").length, 0);
});

test("who works is one line with their faces and how far they are", async () => {
  const { room } = await withCrew(CREW);
  const line = q(room, "rm-crew")[0] as VNode;
  assert.match(textOf(line), /2 helpers working, 1 of 4 done, 1 needs you/);
  const faces = findAll(line, (v) => v.act === "thread");
  assert.deepEqual(faces.map((f) => f.data?.["id"]), ["h1", "h2"], "a helper with its own chat can be opened; one without cannot");
  assert.equal(faces[0]?.attrs?.["aria-label"], "Read the contracts: Reading Harbor.pdf");
  assert.equal(faces[1]?.attrs?.["aria-label"], "Check the prices: needs you");
});

test("pressing a face opens that helper chat", async () => {
  const { room, opened } = await withCrew(CREW);
  await room.act("thread", { id: "h1" });
  assert.deepEqual(opened, [{ kind: "chat", id: "h1" }]);
});

test("Stop ends the helpers of this chat and the line goes", async () => {
  const { room, acted } = await withCrew(CREW);
  await room.act("crew-stop");
  await settle();
  assert.deepEqual(acted, [{ a: "room.crew.stop", i: { thread: "v3" } }]);
  assert.equal(q(room, "rm-crew").length, 0);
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
  assert.equal(q(room, "rm-crew").length, 1);
  const stopping = room.act("crew-stop");
  await room.act("thread", { id: "replies" });
  await settle();
  release();
  await stopping;
  await settle();
  assert.equal(q(room, "rm-crew").length, 0);
});
