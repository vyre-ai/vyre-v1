// The need-you panel is tidy: it draws what waits now, one card for one cause, work nobody did offers no "Done", and what sat for days is one line.
import test from "node:test";
import assert from "node:assert/strict";
import { trayHtml } from "./panels.ts";
import { asksOf, catchupOf } from "./live.ts";
import { groupsOf, short } from "./tray-list.ts";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const task = (id: string, over: Record<string, unknown> = {}) => ({ id, kind: "work", title: `T ${id}`, state: "todo", assigned: { type: "person", id: "usr_1" }, updatedAt: NOW, createdAt: NOW, ...over });
const draw = (tasks: unknown[]) => trayHtml({ asks: asksOf({ items: tasks.map((t) => ({ task: t })) }), projects: [], dark: false, away: false, now: NOW });
const count = (html: string, what: string): number => html.split(what).length - 1;

test("an agent's asks on one goal are one card with the rest folded under it", () => {
  const own = { createdBy: "agt_a", workingNotes: { "goal.id": "goal_1" } };
  const html = draw([task("t1", own), task("t2", own), task("t3", own), task("t4")]);
  assert.equal(count(html, 'class="x7-fold"'), 1);
  assert.equal(count(html, 'class="dn-pos"'), 2, "two cards are counted, not four");
  assert.equal(count(html, 'class="dcard n"'), 4, "the folded ones are still there to open");
});

test("late work nobody did offers Snooze and Drop, never Done", () => {
  const html = draw([task("t1", { due: NOW - DAY })]);
  assert.match(html, /data-act="snooze" data-ask="t1"/);
  assert.match(html, /data-act="drop" data-ask="t1"/);
  assert.doesNotMatch(html, /data-act="approve"/);
  assert.match(html, /data-act="open-task" data-id="t1"/);
});

test("what has sat for days is folded away, and urgent never is", () => {
  const old = { since: NOW - 5 * DAY };
  const base = { project: "", text: "x", action: "Open" };
  const { fresh, aside } = groupsOf([{ ...base, id: "a", ...old }, { ...base, id: "b", ...old, urgent: true }], NOW);
  assert.deepEqual([fresh.map((g) => g[0]!.id), aside.map((g) => g[0]!.id)], [["b"], ["a"]]);
});

test("a long text is cut to its first sentence", () => {
  assert.equal(short("No key is set. Add one in Settings and try again."), "No key is set.");
});

test("a catch-up line keeps the place it is about", () => {
  const c = catchupOf({ digest: { id: "d", items: [{ kind: "finished", line: "ok", subject: { type: "task", id: "t9" } }, { kind: "notice", line: "no" }] } })!;
  assert.deepEqual([...c.did, ...c.changed].map((l) => l.open), [{ kind: "task", id: "t9" }, undefined]);
});
