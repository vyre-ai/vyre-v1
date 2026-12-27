// @nocache  (it reads the whole of ui/src/v2 and apps/app/src/v2)
// Vyre 2.0 does its own work: the presses that still open an old page are counted here, and the count only goes down.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { asksIn, idsOf, line, listedIn, moreThan, oldPages } from "./old-pages.ts";

const ROOT = resolve(import.meta.dirname, "..");
const listed = listedIn(readFileSync(join(ROOT, "scripts/old-pages.txt"), "utf8"));
const { asks, ids } = oldPages(ROOT);

test("nothing new in 2.0 opens an old page", () => {
  assert.deepEqual(moreThan(asks, listed), [], "Do this job inside 2.0. No line may be added to scripts/old-pages.txt, and no number raised.");
});

test("a press that is gone is gone from the list too, so it can not come back", () => {
  assert.deepEqual(moreThan(listed, asks), [], "Good, this one is done: take its line out of scripts/old-pages.txt, or lower its number.");
});

test("an old page nobody asks for any more is taken out of ui/src/v2/older.ts", () => {
  const used = new Set([...asks.keys()].map((a) => a.split(" ")[1]));
  assert.deepEqual([...ids].filter((id) => !used.has(id)), []);
});

test("every way a screen asks is seen", () => {
  const known = idsOf('export type OlderId =\n  | "tasks" | "mail-new" /* one "thing" */ | `file:${string}` | "files-all";');
  assert.deepEqual([...known], ["tasks", "mail-new", "file:", "files-all"]);
  const see = (text: string): string[] => [...asksIn("a.ts", text, known)].map(([ask, times]) => line(ask, times).slice(5));
  assert.deepEqual(see('openOld(app.ctx.older, "tasks")'), ["tasks"]);
  assert.deepEqual(see('job(id ? `file:${id}` : "files-all", "Upload")'), ["file:", "files-all"]);
  assert.deepEqual(see("oldLine('mail-new', 'Write')"), ["mail-new"]);
  assert.deepEqual(see("ctx.older?.(`file:${l.id}`)"), ["file:"]);
  assert.deepEqual(see('<button data-a="older" data-id="file:${E(id)}">'), ["file:"]);
  assert.deepEqual(see('[["tasks", "Tasks", "The list."]].map(([at]) => `<a href="/${at}?old">`)'), ["/tasks?old"]);
  assert.deepEqual(see('location.assign("/console#screen=x")'), ["/console"]);
  assert.deepEqual(see('const A = [job("tasks", "A")]; const B = [...A, job("tasks", "B")];'), ["tasks x2"]);
  assert.deepEqual(see('const A = [job("tasks", "A")]; const by = { run: () => A, loop: () => A };'), ["tasks", "list:A x2"], "a window that borrows a whole list is a press too");
  assert.deepEqual(see('const A = ["x"]; const by = { run: () => A };'), []);
  assert.deepEqual(see('openOld(o, pick(older("tasks")))'), ["tasks"], "one press inside two calls is one press");
  assert.deepEqual(see('export const T: Readonly<Record<string, OlderId>> = { tasks: "tasks", mail: "mail-new" };'), ["tasks", "mail-new"]);
  assert.deepEqual(see('const TO: OlderId = "tasks"; export const go = (o: Older) => openOld(o, TO);'), ["tasks"]);
  assert.deepEqual(see('openOld(o, x ?? ("tasks" as OlderId))'), ["tasks"]);
  assert.deepEqual(see('<button data-act="more-job" data-k="tasks">'), ["tasks"]);
  assert.deepEqual(see('"<button data-k=\\"tasks\\" data-act=\\"more-job\\">"'), ["tasks"]);
  assert.deepEqual(see('// openOld(older, "tasks")\n/* job("tasks") */ say("tasks")'), []);
});

test("a second press to the same old page in the same file is refused too, and a number only goes down", () => {
  const list = listedIn("# words\n\na.ts tasks x2\n\na.ts mail-new\n");
  assert.deepEqual(moreThan(new Map([["a.ts tasks", 3], ["a.ts mail-new", 1]]), list), ["a.ts tasks x3 (against 2)"]);
  assert.deepEqual(moreThan(list, new Map([["a.ts tasks", 1], ["a.ts mail-new", 1]])), ["a.ts tasks x2 (against 1)"]);
});
