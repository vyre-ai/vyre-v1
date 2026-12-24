// Where the operator message goes on the Anthropic wire. A {"role":"system"} entry in `messages` is taken by some models only, and it has placement rules: it follows a user message, is the
// last entry, is never the first, and two in a row are one. Anywhere else, and on a model that does not take one, the words go as a delimited block at the end of the user turn.
import test from "node:test";
import assert from "node:assert/strict";
import { anthropic, placeOperator, takesSystemMessage } from "../src/drivers/api/anthropic.ts";
import type { CallRequest } from "../src/drivers/api/types.ts";

const req = (model: string, messages: CallRequest["messages"], operator = "The time is 9."): CallRequest => ({
  model,
  system: [{ text: "S", stable: true }],
  tools: [],
  messages,
  operator,
  maxOutputTokens: 100,
  prefixHash: "h",
});
const wire = (r: CallRequest): any[] => (anthropic.request(r).body as any).messages; // standard-ok: a test reads the untyped JSON of a request body

test("the capability table: named models take a system message, Sonnet 5 and older and unknown models do not", () => {
  for (const m of ["claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-fable-5-2", "claude-fable-5", "claude-mythos-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"])
    assert.equal(takesSystemMessage(m), true, m);
  for (const m of ["claude-sonnet-5", "claude-sonnet-4-6", "claude-opus-4-7", "claude-haiku-4-5", "some-new-model", ""])
    assert.equal(takesSystemMessage(m), false, m);
});

test("a supported model gets the system message last, after the user message", () => {
  const m = wire(req("claude-sonnet-5-5", [{ role: "user", text: "hi" }]));
  assert.equal(m.length, 2);
  assert.deepEqual(m[1], { role: "system", content: "The time is 9." });
  assert.notEqual(m[0].role, "system", "never the first entry");
});

test("a model that does not take one gets a delimited block at the end of the last user turn, and no system entry", () => {
  const m = wire(req("claude-sonnet-5", [{ role: "user", text: "hi" }]));
  assert.equal(m.length, 1);
  assert.equal(m.some((x) => x.role === "system"), false);
  assert.deepEqual(m[0].content.at(-1), { type: "text", text: "<vyre-operator>\nThe time is 9.\n</vyre-operator>" });
  // with the session's tag the block is named by it
  const tagged = anthropic.request({ ...req("claude-sonnet-5", [{ role: "user", text: "hi" }]), operatorTag: "a1b2c3d4e5f6" });
  assert.deepEqual((tagged.body as any).messages[0].content.at(-1), { type: "text", text: "<vyre-operator-a1b2c3d4e5f6>\nThe time is 9.\n</vyre-operator-a1b2c3d4e5f6>" }); // standard-ok: a test reads the untyped JSON of a request body
  // after tool results (a user turn too) the block follows the results
  const t = wire(
    req("claude-sonnet-5", [
      { role: "user", text: "hi" },
      { role: "assistant", text: "", calls: [{ id: "c1", name: "t", input: {} }] },
      { role: "tool", callId: "c1", name: "t", content: "ok", ok: true },
    ]),
  );
  assert.equal(t.at(-1).content[0].type, "tool_result");
  assert.equal(t.at(-1).content.at(-1).type, "text");
});

test("placement rules: no messages makes a user turn, an assistant turn last makes a user turn, two in a row merge", () => {
  const none = wire(req("claude-sonnet-5-5", []));
  assert.equal(none.length, 1);
  assert.equal(none[0].role, "user", "never messages[0] as a system entry");
  const afterAssistant = wire(req("claude-sonnet-5-5", [{ role: "assistant", text: "a", calls: [] }]));
  assert.equal(afterAssistant.at(-1).role, "user", "a system entry must follow a user message");
  const out: Array<{ role: string; content: unknown }> = [{ role: "user", content: [{ type: "text", text: "hi" }] }];
  placeOperator(out, "one", true);
  placeOperator(out, "two", true);
  assert.equal(out.filter((x) => x.role === "system").length, 1);
  assert.equal(out.at(-1)!.content, "one\n\ntwo");
});

test("a request with no operator text carries no operator message on any model", () => {
  const r = { ...req("claude-sonnet-5-5", [{ role: "user", text: "hi" }]) } as CallRequest;
  delete (r as { operator?: string }).operator;
  assert.equal(wire(r).length, 1);
});
