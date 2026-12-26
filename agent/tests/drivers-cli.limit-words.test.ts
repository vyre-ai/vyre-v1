// Claude Code at a full plan, as it really prints it (a saved run of 26 Dec 2026): a line with the time the plan is free again, its own notice written as an assistant message of the model
// "<synthetic>", and a failed result. The time belongs to the failure, and the notice is not the agent's answer.
import test from "node:test";
import assert from "node:assert/strict";
import { createClaudeDecoder } from "../src/drivers/cli/claude.ts";

const NOTICE = "You've hit your 5-hour limit · resets 1:40pm (UTC)";
const FREE = 1_798_292_400;
const line = (o: unknown): string => JSON.stringify(o);
const window = (status: string, more: Record<string, unknown> = {}): string =>
  line({ type: "rate_limit_event", rate_limit_info: { status, resetsAt: FREE, rateLimitType: "five_hour", ...more } });
const own = (text: string): string =>
  line({ type: "assistant", message: { id: "own", model: "<synthetic>", content: [{ type: "text", text }] } });
const said = (text: string): string =>
  line({ type: "assistant", message: { id: "m1", model: "claude-opus-5-5", content: [{ type: "text", text }] } });
const failed = (result: string): string => line({ type: "result", subtype: "success", is_error: true, result });
const run = (d: ReturnType<typeof createClaudeDecoder>, lines: string[]) => lines.flatMap((l) => d.push(l));
const texts = (events: ReturnType<typeof run>): string => events.map((e) => (e.type === "text" ? e.text : "")).join("");
const error = (events: ReturnType<typeof run>) => events.flatMap((e) => (e.type === "end" && e.error ? [e.error] : []))[0];

test("a full plan: the failure says when it is free again, and the program's notice is not the agent's words", () => {
  const events = run(createClaudeDecoder(), [window("rejected"), own(NOTICE), failed(NOTICE)]);
  assert.equal(texts(events), "");
  assert.deepEqual(error(events), { message: NOTICE, resetsAt: FREE * 1000 });
});

test("the next try in the same program still knows the time, until the program says the plan is open", () => {
  const d = createClaudeDecoder();
  run(d, [window("rejected"), own(NOTICE), failed(NOTICE)]);
  assert.equal(error(run(d, [own(NOTICE), failed(NOTICE)]))?.resetsAt, FREE * 1000);
  assert.equal(error(run(d, [window("allowed"), failed(NOTICE)]))?.resetsAt, undefined);
});

test("a window that is only for one model has a time too", () => {
  const events = run(createClaudeDecoder(), [window("rejected", { rateLimitType: "seven_day_opus" }), failed(NOTICE)]);
  assert.equal(error(events)?.resetsAt, FREE * 1000);
});

test("another failure is given no time, also while a window is full", () => {
  assert.equal(error(run(createClaudeDecoder(), [window("rejected"), failed("Invalid API key")]))?.resetsAt, undefined);
});

test("what the agent itself wrote before the limit stays", () => {
  assert.equal(texts(run(createClaudeDecoder(), [said("The first half."), window("rejected"), own(NOTICE), failed(NOTICE)])), "The first half.");
});

test("when the program's own words are all there is and nothing failed, they are the answer, once", () => {
  const done = (result?: string) => line({ type: "result", subtype: "success", is_error: false, ...(result === undefined ? {} : { result }) });
  assert.equal(texts(run(createClaudeDecoder(), [own("Nothing to do."), done("Nothing to do.")])), "Nothing to do.");
  assert.equal(texts(run(createClaudeDecoder(), [own("Nothing to do."), done()])), "Nothing to do.");
});
