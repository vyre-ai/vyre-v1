// On the phone a finished reply names an agent by name, never by its code.
import test from "node:test";
import assert from "node:assert/strict";
import { viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

test("a finished reply on the phone names the agent it speaks of", () => {
  const t: Thread = { project: { id: "p", n: "Calls" }, thread: { id: "t", n: "Chat", who: ["agt_01abc"] }, messages: [{ k: "m", by: "agt_01abc", t: "Ask agt_01abc, or see [[Harbor notes]].", at: "9:00" }] } as unknown as Thread;
  const html = viewThread(t, {}, "", { me: "usr_me", names: { agt_01abc: "Dex" } });
  assert.match(html, /Ask (<span[^>]*>)?Dex/);
  assert.doesNotMatch(html.replace(/="[^"]*"/g, ""), /agt_01abc/);
  assert.match(html, /Harbor notes/);
});
