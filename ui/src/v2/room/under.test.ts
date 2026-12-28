// Work in the replies under a channel's messages is told to the channel, thread by thread.
import test from "node:test";
import assert from "node:assert/strict";
import type { LiveNow } from "./queries.ts";
import { createUnder } from "./under.ts";

function open() {
  const frames = new Map<string, (f: unknown) => void>();
  const closed: string[] = [];
  let rows: LiveNow[] = [];
  const under = createUnder({
    open: (thread, frame) => (frames.set(thread, frame), { close: () => void closed.push(thread) }),
    nameOf: (id) => id,
    later: () => undefined,
    onRows: (r) => (rows = r),
  });
  return { under, closed, rows: () => rows, frame: (thread: string, f: unknown) => frames.get(thread)?.(f) };
}
const at = (thread: string, by = "spark") => ({ thread, by, text: "" });

test("one agent at work in two replies is two lines, each with its own thread and its own steps", () => {
  const o = open();
  o.under.read([at("r1"), at("r2")]);
  o.frame("r1", { type: "start", turnId: "a", agentId: "spark" });
  o.frame("r2", { type: "start", turnId: "b", agentId: "spark" });
  o.frame("r2", { type: "step", turnId: "b", steps: [{ id: "s", name: "Bash", say: "Running a command", state: "live" }] });
  assert.deepEqual(o.rows().map((r) => [r.thread, r.by, r.now]), [["r1", "spark", undefined], ["r2", "spark", "Running a command"]]);
});

test("the answer's words stay in the replies: the line only says that it writes, and goes at once when the turn ends", () => {
  const o = open();
  o.under.read([at("r1")]);
  o.frame("r1", { type: "start", turnId: "a", agentId: "spark" });
  o.frame("r1", { type: "text", turnId: "a", text: "The code is 4711" });
  assert.equal(o.rows()[0]?.now, "Writing");
  assert.doesNotMatch(JSON.stringify(o.rows()), /4711/);
  o.frame("r1", { type: "end", turnId: "a", messageId: "m1" });
  assert.deepEqual(o.rows(), []);
});

test("a thread nobody works in any more is let go, and another chat starts with none", () => {
  const o = open();
  o.under.read([at("r1"), at("r2", "nova")]);
  o.under.read([at("r2", "nova")]);
  assert.deepEqual(o.closed, ["r1"]);
  assert.deepEqual(o.rows().map((r) => r.thread), ["r2"]);
  o.under.reset();
  assert.deepEqual(o.closed, ["r1", "r2"]);
  o.under.read([at("r2", "nova")]);
  assert.equal(o.rows().length, 1, "the same work is told again after the chat was left");
});
