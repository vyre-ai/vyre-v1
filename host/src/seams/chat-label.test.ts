import test from "node:test";
import assert from "node:assert/strict";
import { chatLabel } from "./chat-label.ts";

const row = (parent_id: string | null, label = 0) => ({ id: "x", type: "thread", parent_id, label, owner_id: null, holds: 0 });
const resources = new Map([
  ["thr_own", row("spc_a", 2)],
  ["thr_reply", row("spc_a")],
  ["thr_in_channel", row("chn_a")],
  ["chn_a", row("prj_a")],
  ["prj_a", row("spc_a", 3)],
  ["thr_plain", row("spc_a")],
  ["spc_a", row(null)],
]);
const threads = new Map<string, { channelId?: string | null; parentThreadId?: string | null }>([
  ["thr_reply", { parentThreadId: "thr_own" }],
  ["thr_new", { channelId: "chn_a" }],
]);
const of = (id: string) => chatLabel({ resource: (x) => resources.get(x), thread: (x) => threads.get(x) }, id);

test("a chat has the highest label on itself, what it replies in, its channel and what holds those", () => {
  assert.equal(of("thr_own"), "confidential");
  assert.equal(of("thr_reply"), "confidential", "a reply takes the label of the chat it replies in");
  assert.equal(of("thr_in_channel"), "restricted", "a chat takes what is above its channel");
  assert.equal(of("thr_new"), "restricted", "a chat access has not registered yet still has its channel");
  assert.equal(of("thr_plain"), undefined);
  assert.equal(of("thr_nothing"), undefined);
});
