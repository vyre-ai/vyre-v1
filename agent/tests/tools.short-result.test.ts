// What a model reads of a long tool result: the start and the end, with plain words saying it was cut and how to get the rest.
import test from "node:test";
import assert from "node:assert/strict";
import { shortResult, TOOL_RESULT_CHARS, WHOLE_RESULT_CHARS } from "../src/tools/short-result.ts";
import { threadMessages } from "../src/drivers/api/messages.ts";
import { GO_ON } from "../../lib/work-rule.ts";
import { turnInput } from "../src/drivers/api/testing.ts";
import { loadGenerated } from "../src/tools/harness.ts";

const long = (n: number): string => `START${"x".repeat(n - 8)}END`;

test("a result within the limit is returned as it is", () => {
  const text = long(TOOL_RESULT_CHARS);
  assert.equal(shortResult("records_query", text), text);
});

test("a long result keeps its start and end and says how much was cut and how to get it", () => {
  const out = shortResult("records_query", long(200_000));
  assert.ok(out.startsWith("START"));
  assert.ok(out.endsWith("END"));
  assert.ok(out.length < TOOL_RESULT_CHARS + 600);
  assert.match(out, /cut 170000 characters out of the middle/);
  assert.match(out, /call the tool again asking for less/);
});

test("what the model must read whole (found tools and their schemas, a skill) is only held to the larger limit", () => {
  for (const tool of ["tool_search", "load_skill"]) {
    const text = long(WHOLE_RESULT_CHARS);
    assert.equal(shortResult(tool, text), text);
    assert.ok(shortResult(tool, long(WHOLE_RESULT_CHARS + 1_000)).length < WHOLE_RESULT_CHARS + 600);
  }
});

test("a cut never splits a two-unit character", () => {
  for (const lead of ["", "a"]) {
    const out = shortResult("records_query", lead + "\u{1F600}".repeat(40_000));
    assert.doesNotMatch(out, /\p{Surrogate}/u);
  }
});

test("the result of an approved call reaches the model cut the same way", () => {
  const out = threadMessages({
    ...turnInput(),
    resumed: { toolName: "records_query", approved: true, result: { ok: true, content: long(90_000) } },
  } as never);
  const last = out[out.length - 1];
  assert.ok(last?.role === "user" && last.text.length < TOOL_RESULT_CHARS + 2_000);
});

test("an API agent told that a person declined is told not to go around it; one told yes is not", () => {
  const told = (approved: boolean): string => {
    const out = threadMessages({
      ...turnInput(),
      resumed: { toolName: "mail_send", approved, result: approved ? { ok: true, content: {} } : { ok: false, content: { code: "denied", message: "A person did not approve this." } } },
    } as never);
    const last = out[out.length - 1];
    assert.ok(last?.role === "user");
    return last.text;
  };
  assert.ok(told(false).endsWith(`${GO_ON})`), told(false));
  assert.equal(told(true).includes(GO_ON), false);
});

test("of the browser and screen tools only four are listed; the rest are found with tool_search", () => {
  const { catalog, defaults } = loadGenerated();
  const browser = catalog.all.filter((t) => /^(chrome|browser|screen)_/.test(t.name));
  assert.deepEqual(
    browser
      .filter((t) => defaults.has(t.name))
      .map((t) => t.name)
      .sort(),
    ["chrome_act", "chrome_snapshot", "screen_click", "screen_screenshot"],
  );
});
