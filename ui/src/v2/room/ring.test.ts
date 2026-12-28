// The ring around the message box: one light for each agent at work, in its own colour. Whoever waits has none.
import test from "node:test";
import assert from "node:assert/strict";
import { keepDraftsIn } from "../kept-words.ts";
import { createSampleData } from "./sample.ts";
import { findAll, type VNode } from "./vnode.ts";
import type { Crew } from "./queries.ts";
import { boot, q, settle } from "./test-boot.ts";

async function at(thread: string, crew: Crew | null = null) {
  keepDraftsIn(null);
  const base = createSampleData().data;
  const sample = createSampleData();
  const got = await boot({ data: { ...sample.data, get: async (name, i) => (name === "room.crew" ? crew : base.get(name, i)) } });
  await got.room.act("thread", { id: thread });
  await settle();
  return q(got.room, "rm-ring")[0] as VNode;
}

const lights = (v: VNode): string[] => Object.entries(findAll(v, (n) => !!n.vars)[0]?.vars ?? {}).filter(([k]) => /^--l[123]$/.test(k)).map(([, c]) => c);
const lit = (v: VNode): boolean => String(v.cls).split(" ").includes("on");

test("a working agent puts one light on the ring, in a colour", async () => {
  const ring = await at("list");
  assert.equal(lit(ring), true);
  assert.equal(lights(ring).length, 1);
  assert.match(lights(ring)[0]!, /^#[0-9a-f]{3,6}$/i);
});

test("a helper at work adds a light, one that waits for you adds none", async () => {
  const member = (id: string, agent: string, state: "working" | "needs_you") => ({ id, agent, title: id, state, chat: false });
  const ring = await at("list", { total: 2, done: 0, working: 1, needs: 1, members: [member("h1", "otto", "working"), member("h2", "rook", "needs_you")] });
  assert.equal(lights(ring).length, 2);
});

test("the ring rests when nobody works", async () => {
  const ring = await at("v3");
  assert.equal(lit(ring), false);
  assert.equal(lights(ring).length, 0);
});
