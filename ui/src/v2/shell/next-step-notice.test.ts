// The notice above the bar offers the server's next step as a button when a press can do it (ticket 736).
import test from "node:test";
import assert from "node:assert/strict";
import { notice } from "./ask.ts";
import { withStep } from "../../../../lib/words/next-step.ts";
import type { App } from "./app.ts";

function drawn(text: string): string {
  let html = "";
  const sg = { querySelector: () => null, insertAdjacentHTML: (_: string, h: string) => void (html += h) };
  notice({ sg } as unknown as App, text);
  return html;
}

test("Report a problem is a button, not words in the sentence", () => {
  const html = drawn(withStep("Something went wrong on our side.", { next: [{ kind: "report", label: "Report a problem" }] }));
  assert.match(html, /<span>Something went wrong on our side\.<\/span>/);
  assert.match(html, /data-act="next-press" data-k="report">Report a problem<\/button>/);
});

test("a step a press cannot do stays words, with no button", () => {
  const html = drawn(withStep("That name is taken.", { next: [{ kind: "wait", label: "Wait a moment" }] }));
  assert.match(html, /That name is taken\. Wait a moment\./);
  assert.doesNotMatch(html, /next-press/);
});
