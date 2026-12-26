// Fifty models in the chat's model menu: a person sees the search field, the short list and the companies, and can pick one.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { boot, settle } from "./test-boot.ts";
import type { Room } from "./room.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const MODELS = [
  ...Array.from({ length: 25 }, (_, i) => ({ id: `openai/gpt-${i + 1}`, name: `GPT ${i + 1}`, provider: "openrouter" })),
  ...Array.from({ length: 25 }, (_, i) => ({ id: `google/gemini-${i + 1}`, name: `Gemini ${i + 1}`, provider: "openrouter" })),
];

async function open(): Promise<Room> {
  const sample = createSampleData();
  const data = sample.data;
  const get = data.get.bind(data) as (q: string, i: unknown) => Promise<unknown>;
  const act = data.act.bind(data) as (a: string, i: unknown) => Promise<unknown>;
  let runs = "openai/gpt-2";
  const patched = {
    ...data,
    get: ((q: string, i: unknown) => (q === "room.brain" ? Promise.resolve({ models: MODELS, accounts: [], model: runs, account: "" }) : get(q, i))) as typeof data.get,
    act: ((a: string, i: unknown) => (a === "room.brain.set" ? ((runs = (i as { model: string }).model), Promise.resolve({ ok: true })) : act(a, i))) as typeof data.act,
  };
  const { room } = await boot({ data: patched });
  await settle();
  await room.act("pop", { kind: "ai" });
  return room;
}

const pop = (room: Room): VNode => findAll(room.tree(), (v) => hasCls(v, "rm-pop"))[0] as VNode;
const buttons = (room: Room): VNode[] => findAll(pop(room), (v) => v.tag === "button" && !hasCls(v, "ai-add"));
const field = (room: Room): VNode | undefined => findAll(pop(room), (v) => v.tag === "input")[0];
const heads = (room: Room): string[] => findAll(pop(room), (v) => hasCls(v, "mp-head")).map(textOf);

test("the menu opens short, with a search field, and All models shows the rest by company", async () => {
  const room = await open();
  assert.equal(field(room)?.attrs?.["id"], "rm-find");
  assert.equal(room.takeFocus(), "picker");
  assert.equal(textOf(buttons(room)[0]!), "GPT 2");
  assert.equal(buttons(room)[0]?.attrs?.["aria-checked"], "true");
  assert.equal(buttons(room).length, 9);
  assert.deepEqual(heads(room), []);
  await room.act("allmodels");
  assert.deepEqual(heads(room), ["Google", "OpenAI"]);
  assert.equal(buttons(room).length, 50);
});

test("typing finds a model and it can be picked; closing forgets the words and All models", async () => {
  const room = await open();
  await room.act("allmodels");
  room.input("find", "gemini 17");
  assert.equal(field(room)?.attrs?.["value"], "gemini 17");
  assert.deepEqual(buttons(room).map(textOf), ["Gemini 17"]);
  await room.act("choose", { ...buttons(room)[0]!.data } as Record<string, string>);
  assert.equal(room.state.model, "google/gemini-17");
  assert.equal(room.state.pop, null);
  await room.act("pop", { kind: "ai" });
  assert.equal(field(room)?.attrs?.["value"], "");
  assert.equal(textOf(buttons(room)[0]!), "Gemini 17");
  assert.deepEqual(heads(room), []);
});

test("Escape and a press outside also forget what was typed", async () => {
  const room = await open();
  room.input("find", "gemini");
  room.key("menu", "Escape");
  await room.act("pop", { kind: "ai" });
  assert.equal(field(room)?.attrs?.["value"], "");
  room.input("find", "gemini");
  await room.act("dismiss");
  await room.act("pop", { kind: "ai" });
  assert.equal(field(room)?.attrs?.["value"], "");
});
