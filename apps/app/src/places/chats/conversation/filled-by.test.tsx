// A message an agent filled in through an automation goes out under a person's name: a quiet line below it names the agent, for the person themselves and for everybody else.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageView } from "./MessageView.tsx";
import { timeline } from "./model.ts";
import type { Message } from "./model.ts";

const NAMES: Record<string, string> = { usr_dana: "Dana Reyes", usr_maya: "Maya Chen", agt_scout: "Scout" };
const nameOf = (id: string): string => NAMES[id] ?? id;
const kindOf = (id: string): "person" | "agent" => (id.startsWith("agt_") ? "agent" : "person");
const clock = { now: Date.UTC(2025, 9, 9, 10, 0), zone: "UTC" } as never;
const m = {
  messageId: "msg_f1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_dana" }, kind: "text", body: "Launch is Friday.",
  blocks: [], depth: 0, attachments: [], reactions: [], pinned: false, createdAt: Date.UTC(2025, 9, 9, 9, 0), filledBy: "agt_scout",
} as unknown as Message;

const words = (msg: Message, me: string): string =>
  timeline([msg], { meId: me, nameOf, kindOf, clock })
    .filter((i) => i.kind !== "day")
    .map((i) => renderToStaticMarkup(<MessageView item={i} actions={{ nameOf, copy() {}, react() {}, showMenu() {} } as never} meId={me} />))
    .join("")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

test("everybody reads which agent filled it in, and for whom", () => {
  assert.match(words(m, "usr_maya"), /Filled in by Scout for Dana Reyes, through an automation/);
  assert.match(words(m, "usr_dana"), /Filled in by Scout for you, through an automation/);
});

test("a message the person typed says nothing", () => {
  const { filledBy: _f, ...typed } = m as Message & { filledBy?: string };
  for (const me of ["usr_maya", "usr_dana"]) assert.doesNotMatch(words(typed as Message, me), /Filled in/);
});

test("the line stands under the words it is about, never between them and the message before", () => {
  for (const me of ["usr_maya", "usr_dana"]) assert.match(words(m, me), /Launch is Friday\..*Filled in by Scout/, me);
});
