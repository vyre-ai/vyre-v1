// The job an automation gave an agent, on the phone: the same folded card as on a computer, not the brief written for the agent and not nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { messagesOf } from "../room/live.ts";
import { msgOf } from "./live.ts";
import { cardsOf, viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

const BODY = "## Goal\nList the hearings.\n\n## Finish\nCall task_submit.";

test("a job from an automation has its card's place on the phone, and the card is drawn into it", () => {
  const row = { messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_a" }, kind: "text", body: BODY, blocks: [{ type: "job_brief", data: { goal: "List the hearings." } }], createdAt: 1 } as unknown as Parameters<typeof messagesOf>[0];
  const messages = messagesOf(row).map(msgOf);
  const t: Thread = { project: { id: "p", n: "p" }, thread: { id: "t", n: "Chat", who: [], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages };
  const html = viewThread(t, {}, "", { me: "usr_a", names: {} });
  assert.match(html, /data-askcard="m1"/);
  assert.doesNotMatch(html, /task_submit|## Goal/);
  assert.deepEqual(cardsOf(messages).map((c) => c.id), ["m1"]);
});
