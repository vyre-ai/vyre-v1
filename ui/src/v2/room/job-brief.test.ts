// A job's chat starts with the job in one line, not with the words written for the agent. They open on a press.
import assert from "node:assert/strict";
import test from "node:test";
import { briefView } from "./job-brief.ts";
import type { BriefMessage } from "./job-brief.ts";
import { messagesOf } from "./live.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const BODY = "## Goal\nList the hearings.\n\n## Context\nAutomation: aut_01a2b6f84fab442e\nThe court is in Austin.\n\n## Finish\nCall task_submit.";
const row = { messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_a" }, kind: "text", body: BODY, blocks: [{ type: "job_brief", v: 1, id: "b1", traceId: "t", data: { goal: "List the hearings." } }], createdAt: 5, depth: 0, attachments: [], reactions: [], pinned: false };
const words = (n: VNode | string): string => (typeof n === "string" ? n : n.children.map(words).join(" "));

test("the job's first message is a card with one line, and the rest only after Details", () => {
  const out = messagesOf(row as unknown as Parameters<typeof messagesOf>[0]);
  assert.deepEqual(out.map((m) => m.k), ["brief"], "no typed bubble and no line about a thing the chat cannot show");
  const card = (open: boolean): string => words(briefView(out[0] as BriefMessage, h("span", null), open));
  assert.match(card(false), /Job from an automation List the hearings\. Details/);
  assert.doesNotMatch(card(false), /Austin|##|task_submit|aut_/);
  assert.match(card(true), /The court is in Austin\./);
  assert.doesNotMatch(card(true), /##|task_submit|aut_/);
});
