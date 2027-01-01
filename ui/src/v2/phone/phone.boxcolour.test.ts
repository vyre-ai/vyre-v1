// A chat with one agent: the phone box takes that agent's colour for its edge, a team chat stays plain.
import assert from "node:assert/strict";
import test from "node:test";
import { viewThread } from "./threads.ts";
import { COLOURS, recipe } from "../faces/shapes.ts";

const thread = (who: string[], of?: { agent: string }) => ({ ...base(who), ...(of ? { of } : {}) }) as never;
const base = (who: string[]) => ({ project: { id: "p", n: "P" }, thread: { id: "t", n: "", who, people: [], line: "", st: "done", at: "", asks: [] }, messages: [] });

test("one agent: the box carries its colour", () => {
  assert.ok(viewThread(thread(["mira"], { agent: "mira" }), {}, "").includes(`style="--c:${COLOURS[recipe("mira").colour]!.body}"`));
});

test("one agent: your own bubbles are washed with its colour", () => {
  assert.match(viewThread(thread(["mira"], { agent: "mira" }), {}, ""), /<div class="chat[^"]*" data-tint style="--c:/);
  assert.doesNotMatch(viewThread(thread(["mira", "otto"]), {}, ""), /data-tint/);
});

test("a team: no colour on the box", () => {
  assert.doesNotMatch(viewThread(thread(["mira", "otto"]), {}, ""), /v-box[^>]*--c:/);
});
