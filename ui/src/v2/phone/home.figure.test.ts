// A card of the phone Home says how far a project is by the same rule as the tile on a wide screen (shell/tile.ts), and says no number when there is none.
import assert from "node:assert/strict";
import test from "node:test";
import { figure } from "../shell/tile.ts";
import { projectOf } from "../shell/live.ts";
import type { Project } from "../shell/types.ts";
import { card } from "./home.ts";
import { cardOf } from "./live.ts";

const NOW = Date.UTC(2026, 11, 26, 12);
const DAY = 86_400_000;
const goal = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ id: "gol_1", title: "Open the new office", status: "active", tasks: 0, tasksDone: 0, ...o });
const words = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const shown = (o: Record<string, unknown>): string => words(card(cardOf(projectOf(goal(o))), () => NOW));

test("a project that counts stages says how many are passed, not 0", () => {
  const text = shown({ stops: { done: 3, total: 5, what: "stages" } });
  assert.match(text, /\b3 of 5 stages\b/);
  assert.doesNotMatch(text, /\b0\b/);
});

test("a project with a start, an end and work says which day it is", () => {
  const o = { from: NOW - 4 * DAY, deadline: NOW + 12 * DAY, days: Array.from({ length: 14 }, () => 1) };
  const p: Project = projectOf(goal(o));
  assert.match(shown(o), new RegExp(`${figure(p, NOW).big} ${figure(p, NOW).of}`));
});

test("a project with only an end date and no tasks says no number", () => {
  assert.doesNotMatch(shown({ deadline: NOW + 12 * DAY }), /\b0\b/);
  assert.equal(projectOf(goal({ deadline: NOW + 12 * DAY })).num, "");
});
