import { forgetKept } from "../../lib/kept-results.ts";
// What a model reads of a long tool result: the start and the end, with plain words saying it was cut and how to get the rest.
import test from "node:test";
import assert from "node:assert/strict";
import { foldedList, HELPER_RESULT_CHARS, keepForLater, keptOwner, keptSlice, shortResult, TOOL_RESULT_CHARS, WHOLE_RESULT_CHARS } from "../src/tools/short-result.ts";
import { compact, threadMessages } from "../src/drivers/api/messages.ts";
import { GO_ON } from "../../lib/work-rule.ts";
import { turnInput } from "../src/drivers/api/testing.ts";
import { createApiTools } from "../src/drivers/open/api-tools.ts";
import { loadGenerated } from "../src/tools/harness.ts";

const long = (n: number): string => `START${"x".repeat(n - 8)}END`;

test("a result within the limit is returned as it is", () => {
  const text = long(TOOL_RESULT_CHARS);
  assert.equal(shortResult("records_query", text), text);
});

test("a helper is given less of a long result, and a whole file read still fits", () => {
  const out = shortResult("records_query", long(200_000), undefined, HELPER_RESULT_CHARS);
  assert.ok(out.length < HELPER_RESULT_CHARS + 600 && out.length < TOOL_RESULT_CHARS);
  const read = long(20_000 + 1_000);
  assert.equal(shortResult("files_read", read, undefined, HELPER_RESULT_CHARS), read);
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

test("the middle of a cut result is read by the one who was given it, and by nobody else", () => {
  const text = `START${"a".repeat(60_000)}MIDDLE${"b".repeat(60_000)}END`;
  const owner = keptOwner("thr_1", "agt_1", "usr_1");
  const out = shortResult("terminal_run", text, owner);
  const [, id, from] = /fileId "(kept:[A-Za-z0-9]+)", offset (\d+)/.exec(out)!;
  assert.equal(Number(from), 20_000);
  assert.equal(keptSlice(owner, id!, 60_005, 6)?.text, "MIDDLE");
  assert.equal(keptSlice(owner, id!, Number(from), 1_000_000)?.text.length, 20_000, "one read stays under the cut");
  for (const other of [keptOwner("thr_2", "agt_1", "usr_1"), keptOwner("thr_1", "agt_2", "usr_1"), keptOwner("thr_1", "agt_1", "usr_2")])
    assert.equal(keptSlice(other, id!, 0, 10), null);
});

test("what was kept is forgotten when access may have become smaller", () => {
  const owner = keptOwner("thr_9", "agt_9", "usr_9");
  const id = /fileId "(kept:[A-Za-z0-9]+)"/.exec(shortResult("terminal_run", "y".repeat(60_000), owner))![1]!;
  forgetKept();
  assert.equal(keptSlice(owner, id, 0, 10), null);
});

test("a tidy-up lists the long results it folded away, and the agent reads one back without running the call", async () => {
  forgetKept();
  const owner = keptOwner("t1", "a1", "sam");
  const rows = `ROWS ${"r".repeat(6_000)}`;
  const cut = shortResult("records_query", long(200_000), owner);
  for (const content of [rows, cut, "short"]) keepForLater(owner, content);
  const tool = (name: string, content: string) => ({ role: "tool" as const, callId: name, name, content, ok: true });
  const out = await compact(0, [{ role: "user", text: "count them" }, tool("rows", rows), tool("big", cut), tool("tiny", "short")], 100_000, async () => "counted", undefined, true);
  const head = (out.messages[0] as { text: string }).text;
  const ids = [...head.matchAll(/- (\w+): files_read with fileId "(kept:\w+)"/g)];
  assert.deepEqual(ids.map((m) => m[1]), ["rows", "big"]);
  assert.equal(keptSlice(owner, ids[0]![2]!, 0, 5)?.text, "ROWS ");
  assert.equal(keptSlice(owner, ids[1]![2]!, 0, 5)?.text, "START");
  assert.equal(keptSlice(keptOwner("t1", "a1", "kim"), ids[0]![2]!, 0, 5), null, "another person\x27s turn cannot open it");
  forgetKept();
  assert.equal(keptSlice(owner, ids[0]![2]!, 0, 5), null, "gone once anyone may see less");
  assert.equal(foldedList([{ role: "user" }]), "");
});

test("only a helper's turn carries the smaller limit", async () => {
  const session = { toolsFor: () => ({ listed: [], searchable: [] }), loaded: () => new Set<string>() };
  const tools = createApiTools({ session: session as never, space: "spc_1", system: () => [], thread: (id) => ({ kind: id === "thr_h" ? "helper" : "chat", planMode: false }) });
  const limit = async (threadId: string) => (await tools.context({} as never, { ...turnInput("m"), threadId })).resultChars;
  assert.deepEqual([await limit("thr_h"), await limit("thr_c")], [HELPER_RESULT_CHARS, undefined]);
});
