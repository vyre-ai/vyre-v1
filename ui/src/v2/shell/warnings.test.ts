// A warning in Needs you (a failed run, an agent that is stuck) has one button that leads to the thing, not the two answers of a question. The last test is in a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { messagesOf } from "../room/live.ts";
import { asksOf } from "./live.ts";
import { maps } from "../phone/live.ts";
import { viewAsk } from "../phone/ask.ts";
import type { AskUi } from "../phone/ask.ts";
import type { Asks } from "../phone/types.ts";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());

const askFor = (task: Record<string, unknown>) => asksOf({ items: [{ task: { id: "t1", kind: "unblock", title: "Morning summary failed", summary: "The mail server did not answer.", ...task } }] })[0]!;

test("a failed automation run has Open, which leads to the automation", () => {
  const a = askFor({ source: { kind: "run", id: "run_1" }, workingNotes: { "run.failed": "aut_9" } });
  assert.deepEqual([a.action, a.opens, a.yes, a.no], ["Open", { kind: "loop", id: "aut_9" }, undefined, { key: "cannot", label: "Not now" }]);
});

test("a failed run that is no automation leads to the chat that asked for it", () => {
  const a = askFor({ source: { kind: "run", id: "run_1" }, workingNotes: { "run.failed": "run_1" }, askThreadId: "thr_4" });
  assert.deepEqual([a.action, a.opens], ["Open", { kind: "chat", id: "thr_4" }]);
});

test("an agent that is stuck is read by its name and leads to its chat", () => {
  const a = askFor({ title: "Ada is stuck", summary: "Sign in to Claude again.", source: { kind: "chat", id: "thr_2" }, workingNotes: { warning: "stuck" } });
  assert.deepEqual([a.text, a.detail, a.action, a.opens], ["Ada is stuck", "Sign in to Claude again.", "Open", { kind: "chat", id: "thr_2" }]);
});

test("a question that asks for something keeps its own two answers", () => {
  const a = askFor({ title: "Plug in the printer", source: { kind: "chat", id: "thr_2" }, askThreadId: "thr_2" });
  assert.deepEqual([a.action, a.opens, a.yes?.key], ["Done, continue", undefined, "resolved"]);
});

test("a warning with nowhere to lead keeps the answers it had, so it can still be cleared", () => {
  const a = askFor({ source: { kind: "run", id: "run_1" }, workingNotes: { "run.failed": "run_1" } });
  assert.deepEqual([a.opens, a.yes?.key], [undefined, "resolved"]);
});

test("pressing Open goes there and answers nothing", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await open({ reads: { "shell.asks": [{ id: "t1", project: "", text: "Morning summary failed", action: "Open", kind: "unblock", opens: { kind: "loop", id: "aut_9" }, no: { key: "cannot", label: "Not now" } }] } });
  try {
    await h.page.click(".sg-need");
    await h.page.click('.sg-tray .dcard[data-id="t1"] [data-act=approve]');
    await h.page.waitForSelector(".sg-pane");
    const keys = await h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset["key"] ?? ""));
    assert.ok(keys.some((k) => k.includes("aut_9")), "the automation is open: " + keys.join());
    assert.deepEqual((await h.page.evaluate(() => window.__shell.acts)).filter((a) => a.a === "shell.approve" || a.a === "shell.reject"), []);
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close();
  }
});

test("an answer stopped by a limit leaves a sentence in its chat", () => {
  const row = { messageId: "m1", threadId: "thr_1", kind: "agent", body: "", createdAt: 1, author: { kind: "agent", id: "agt_1" }, blocks: [{ id: "b1", type: "turn_status", data: { state: "cancelled", reason: "limit" } }] };
  const lines = messagesOf(row as unknown as Parameters<typeof messagesOf>[0]).flatMap((m) => (m.k === "line" ? [m.text] : []));
  assert.deepEqual(lines, ["Stopped because it reached a spending or turn limit."]);
});

test("a warning on the phone can be put away, so it does not stand in front of the next question", async () => {
  const raw = { items: [{ task: { id: "t1", kind: "unblock", title: "Mila is stuck", workingNotes: { warning: "stuck" }, source: { kind: "chat", id: "thr_1" } } }] };
  const d = (await maps.get!["phone.asks"]!.out!(raw, {})) as Asks;
  const u: AskUi = { id: "", pick: {}, ev: false, more: false, how: false, say: false, notes: {}, done: "" };
  assert.match(viewAsk(d, u), /data-a="askread"[^>]*>Open<.*data-a="later" data-id="t1"[^>]*>Not now</s);
  assert.deepEqual(maps.act!["phone.reject"]!.input!({ id: "t1", kind: "unblock", note: "Not now" }), { taskId: "t1", action: "cannot", note: "Not now" });
});
