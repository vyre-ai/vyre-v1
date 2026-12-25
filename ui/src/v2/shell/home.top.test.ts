// The top of Home with work in it, as approved: the tabs, See tasks, and no first steps once there is a project.
import assert from "node:assert/strict";
import test from "node:test";
import { headlineHtml } from "./home.ts";
import { wallHtml } from "./view.ts";
import { addMenuHtml } from "./panels.ts";
import type { Checklist, Project } from "./types.ts";

const p = (o: Partial<Project> = {}): Project => ({ id: "a", short: "A", title: "Book 10 demo calls", team: [], num: "3", of: "of 10", trend: "On pace", traj: [0, 1], line: "Testing", spent: 0, running: 0, ...o });
const words = (html: string): string => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const wall = (o: object = {}): string => wallHtml({ projects: [p()], screens: [{ name: "Work", items: [] }], screen: 0, openAsk: null, needs: 0, ...o });
const bar = (html: string): string[] => [.../<div class="x7-sh">(.*?)<\/div>/s.exec(html)![1]!.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => words(m[1]!) || "+");

test("the tabs are Work, Team, Forum, Files, Dashboard and +, with See tasks at the far end", () => {
  assert.deepEqual(bar(wall({ dashboard: true, tasks: true })), ["Work", "Team", "Forum", "Files", "Dashboard", "+", "See tasks"]);
  assert.match(wall({ dashboard: true }), /data-act="open-tool" data-k="team"/);
});

test("a company with no Dashboard page has no tab for it, and + offers it beside a new project", () => {
  assert.deepEqual(bar(wall()), ["Work", "Team", "Forum", "Files", "+"]);
  assert.match(wall(), /data-act="screen-new"[^>]*aria-haspopup="menu"/);
  const offered = (dashboard: boolean): string[] => [...addMenuHtml(0, 0, dashboard).matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]!);
  assert.deepEqual(offered(false), ["New project", "New screen", "Dashboard"]);
  assert.deepEqual(offered(true), ["New project", "New screen"]);
  assert.doesNotMatch(addMenuHtml(0, 0, true, false), /New screen/, "a screen the server does not keep is not offered");
});

test("a project that needs you does not stop the rest being called moving", () => {
  const ask = { id: "t", project: "a", text: "Send?", action: "Approve" };
  for (const waiting of [p({ ask }), p({ trend: "Needs you" })]) assert.equal(words(headlineHtml({ needs: 1, projects: [waiting, p({ id: "b" })] })), "One thing needs you. Everything else is moving.");
  assert.equal(words(headlineHtml({ needs: 1, projects: [p({ trend: "Needs you" })] })), "One thing needs you.");
  assert.equal(words(headlineHtml({ needs: 1, projects: [p({ trend: "Needs you" }), p({ id: "b", paused: true })] })), "One thing needs you.");
});

test("waiting on the other side, holding the target and a test still running count as moving, as approved", () => {
  for (const trend of ["Waiting on them", "Holding", "Too early to call"]) assert.equal(words(headlineHtml({ needs: 0, projects: [p({ trend })] })), "Nothing needs you. Your project is moving.", trend);
});

const steps: Checklist = { visible: true, items: [{ key: "meet_assistant", title: "Meet your Assistant", done: false }, { key: "connect_ai_account", title: "Connect an AI account", done: false }] };
test("with only a drafted project the first steps are still there", () => {
  assert.match(wall({ checklist: steps, projects: [p({ trend: "Draft" })] }), /Getting started\./);
});
test("once there is any project, even a draft, Home no longer asks you to open your first", () => {
  const first = { visible: true, items: [{ key: "open_first_project", title: "Open your first project", done: false }, { key: "invite_someone", title: "Invite someone", done: false }] };
  const html = wall({ checklist: first, projects: [p({ trend: "Draft" })] });
  assert.match(html, /Getting started\. 1 of 2 done\./);
  assert.doesNotMatch(html, /class="x7-next"[^>]*data-key="open_first_project"/);
});
test("with a project under way only what stops the agents is said, not the other first steps", () => {
  const html = wall({ checklist: steps });
  assert.match(html, /Connect an AI account\. Nothing else works without one\./);
  assert.doesNotMatch(html, /Meet your Assistant|Hide this|See all/);
  assert.doesNotMatch(wall({ checklist: { visible: true, items: [steps.items[0]] } }), /Getting started/);
});

test("the open screen tab says it is the current one, and only that one", () => {
  const html = wall({ screens: [{ name: "Work", items: [] }, { name: "Today", items: [] }], screen: 1 });
  assert.deepEqual([...html.matchAll(/<button[^>]*aria-current="page"[^>]*>(.*?)<\/button>/g)].map((m) => m[1]), ["Today"]);
});
