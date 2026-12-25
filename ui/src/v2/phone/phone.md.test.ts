import test from "node:test";
import assert from "node:assert/strict";
import { viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

const t: Thread = { project: { id: "gol_1", n: "Demo calls" }, thread: { id: "thr_1", n: "Call list", who: ["agt_q"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [{ k: "m", by: "agt_q", at: "", t: "This is **done**.\n\n- one\n- two\n\n<img src=x onerror=alert(1)> [bad](javascript:alert(1))" }] };

test("an answer on the phone is drawn like on the computer, with no raw signs", () => {
  const html = viewThread(t, {}, "", { me: "usr_me", names: { agt_q: "Quill" } });
  assert.match(html, /<strong>done<\/strong>/);
  assert.match(html, /<li>one<\/li><li>two<\/li>/);
  assert.doesNotMatch(html, /\*\*done/);
});

test("words from an answer never become markup or a script link", () => {
  const html = viewThread(t, {}, "", { me: "usr_me", names: {} });
  assert.doesNotMatch(html, /<img src=x|href="javascript:/);
});
