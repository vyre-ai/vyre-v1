import assert from "node:assert/strict";
import { test } from "node:test";
import { isDoing, liveLine, rowsView, short, type RowLook, type WorkRow } from "./rows.ts";
import { findAll, textOf, h, type VNode } from "./vnode.ts";

const row = (over: Partial<WorkRow> = {}): WorkRow => ({ id: "r1", kind: "agent", agentId: "agt_otto", name: "Otto", title: "", state: "working", ...over });
const look = (over: Partial<RowLook> = {}): RowLook => ({ open: new Set(), now: 100_000, mayStop: true, face: () => h("span", { cls: "face" }), body: () => h("ol", { cls: "steps" }, h("li", null, "Opened the sheet")), ...over });
const byClass = (n: VNode, c: string): VNode[] => findAll(n, (v) => String(v.cls ?? "").split(" ").includes(c));
const words = (n: VNode, c: string): string[] => byClass(n, c).map(textOf);

test("what goes on is said as going on, and never made up", () => {
  assert.equal(isDoing("Mira", "Reading every page"), "Mira is reading every page");
  assert.equal(isDoing("Mira", "Waiting for your price"), "Mira is waiting for your price");
  assert.equal(isDoing("Mira", "Running in the background"), "Mira is running in the background");
  assert.equal(isDoing("Mira", ""), "Mira is thinking");
  assert.equal(isDoing("Mira", "npm test"), "Mira: npm test");
});

test("a row says who and what, and finished work is in the past", () => {
  const v = rowsView([row({ doing: "Reading every page", startedAt: 40_000 }), row({ id: "r2", state: "done", startedAt: 0, endedAt: 52_000 }), row({ id: "r3", state: "failed" }), row({ id: "r4" }), row({ id: "r5", state: "needs_you", doing: "Reading" })], look()) as VNode;
  assert.deepEqual(words(v, "wr-what"), ["Reading every page", "Worked for 52 sec", "Failed", "Working", "Needs you"]);
  assert.deepEqual(words(v, "wr-when"), ["1 min"]);
});

test("a count shows only when it is known", () => {
  const v = rowsView([row({ count: { done: 3, total: 7 }, startedAt: 40_000 }), row({ id: "r2", startedAt: 90_000 })], look()) as VNode;
  assert.deepEqual(words(v, "wr-when"), ["3 of 7", "10 s"]);
});

test("a command is named by what it is for, with no face", () => {
  const v = rowsView([row({ kind: "command", name: "Mira", title: "Test run", doing: "Running in the background" })], look()) as VNode;
  assert.deepEqual(words(v, "wr-name"), ["Test run"]);
  assert.equal(byClass(v, "face").length, 0);
});

test("a row unfolds where it is, with its steps, Stop and its own chat", () => {
  const shut = rowsView([row({ threadId: "th_9" })], look()) as VNode;
  assert.equal(byClass(shut, "wr-in").length, 0);
  assert.equal(byClass(shut, "wr-row")[0]!.attrs?.["aria-expanded"], "false");
  const open = rowsView([row({ threadId: "th_9" })], look({ open: new Set(["r1"]) })) as VNode;
  assert.deepEqual(words(open, "steps"), ["Opened the sheet"]);
  assert.deepEqual(findAll(byClass(open, "wr-acts")[0]!, (n) => n.tag === "button").map((b) => [b.act, textOf(b)]), [["thread", "Open its chat"], ["work-stop", "Stop"]]);
});

test("Stop shows only on work that goes on, to someone who may stop", () => {
  const open = new Set(["r1"]);
  const stops = (r: WorkRow, l: Partial<RowLook>): number => findAll(rowsView([r], look({ open, ...l })) as VNode, (n) => n.act === "work-stop").length;
  assert.equal(stops(row(), {}), 1);
  assert.equal(stops(row(), { mayStop: false }), 0);
  assert.equal(stops(row({ state: "done" }), {}), 0);
  assert.equal(stops(row({ kind: "helper" }), {}), 0);
  assert.equal(stops(row({ kind: "helper", threadId: "th_9" }), {}), 1);
});

test("nothing going on draws nothing", () => {
  assert.equal(rowsView([], look()), null);
});

test("each row carries the name it flies by, and no word inside it does", () => {
  const v = rowsView([row(), row({ id: "r2" })], look({ open: new Set(["r1"]) })) as VNode;
  assert.deepEqual(findAll(v, (n) => !!n.data?.["fly"]).map((n) => [n.cls?.split(" ")[0], n.data?.["fly"]]), [["wr-item", "r1"], ["wr-item", "r2"]]);
});

test("the line under the last message counts what is really known", () => {
  const line = liveLine(row({ name: "Mira", doing: "Reading every page", startedAt: 88_000, tokens: 1200 }), look()) as VNode;
  assert.equal(textOf(byClass(line, "wr-said")[0]!), "Mira is reading every page");
  assert.equal(textOf(byClass(line, "wr-count")[0]!), "12 s, 1.2k tokens");
  assert.equal(textOf(byClass(liveLine(row(), look()) as VNode, "wr-count")[0]!), "");
  assert.equal(line.attrs?.["aria-expanded"], undefined);
  assert.equal(findAll(line, (n) => n.act === "row-unfold").length, 1);
});

test("a line that waits says for what, its clock stands still, and a press shows everything it used", () => {
  const cy = row({ name: "Cy", state: "needs_you", startedAt: 0, worked: 65_000, tokens: 1200, waitsFor: { kind: "signin", site: "example.com" }, use: { read: 3_400_000, cached: 3_100_000, costMicros: 1_250_000 } });
  const line = liveLine(cy, look({ now: 99_000_000 })) as VNode;
  assert.equal(textOf(byClass(line, "wr-said")[0]!), "Cy is waiting for you to sign in to example.com");
  assert.equal(textOf(byClass(line, "wr-count")[0]!), "1 min, 1.2k tokens");
  assert.equal(byClass(line, "wk-time").length, 0, "nothing in it ticks");
  assert.equal(byClass(line, "wr-shine").length, 0, "nothing shines as if it worked");
  assert.equal(byClass(line, "wr-use").length, 0);
  const open = liveLine(cy, look({ open: new Set(["r1"]) })) as VNode;
  assert.equal(textOf(byClass(open, "wr-use")[0]!), "1.2k tokens written \u00b7 3.4M read, 3.1M of it from the cache \u00b7 $1.25");
  assert.equal(byClass(liveLine(cy, look({ open: new Set(["r1"]), away: true })) as VNode, "wr-use").length, 0);
});

test("a big number is said short", () => {
  assert.deepEqual([0, 999, 1000, 1240, 34_400, 999_499, 999_500, 3_433_800].map(short), ["0", "999", "1k", "1.2k", "34k", "999k", "1M", "3.4M"]);
});
