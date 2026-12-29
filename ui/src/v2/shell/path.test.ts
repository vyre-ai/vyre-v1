// The breadcrumb: what a window's path says, and what its arrows open.
import test from "node:test";
import assert from "node:assert/strict";
import { convPath } from "./path-steps.ts";
import { pathRows, type RowFacts } from "./path-rows.ts";
import { pathHtml } from "./path.ts";
import type { Pane } from "./stage.ts";
import type { Project } from "./types.ts";

const pane = (more: Partial<Pane>): Pane => ({ key: "k", kind: "room", surface: "room", title: "Pricing", icon: "compose", col: "left", conv: true, target: { kind: "chat", id: "c1" }, ...more });
const project = { id: "calls", projectId: "prj_1", title: "Book 10 demo calls", team: [] } as unknown as Project;
const names = (p: Pane, pr?: Project): string[] => convPath(p, pr, 0).steps.map((s) => s.name);

test("a project on its main chat is one name, with its chats behind the arrow after it", () => {
  const c = convPath(pane({ project: "calls" }), project, 0);
  assert.deepEqual([c.steps.map((s) => s.name), c.after, c.steps[0]!.act], [["Book 10 demo calls"], "in:calls", "overview"]);
});

test("another chat of the project stands after it, and the project name then leads back to the main chat", () => {
  const c = convPath(pane({ project: "calls", view: "c2", chatName: "Old test" }), project, 0);
  assert.deepEqual([c.steps.map((s) => s.name), c.steps[0]!.act], [["Book 10 demo calls", "Old test"], "path-home"]);
  assert.deepEqual(names(pane({ project: "calls", view: "m", chatMain: true, chatName: "Main chat" }), project), ["Book 10 demo calls"]);
});

test("replies name the chat they hang under; without the right to read it, it is not named", () => {
  assert.deepEqual(names(pane({ title: "Spark", under: { id: "c0", title: "General" } })), ["General", "Replies"]);
  assert.deepEqual(names(pane({ title: "Spark" })), ["Spark"]);
});

test("a chat with an agent says the agent, then the topic", () => {
  const who = { id: "agt_o", name: "Otto" };
  assert.deepEqual(names(pane({ withAgent: who })), ["Otto", "Pricing"]);
  assert.deepEqual(names(pane({ withAgent: who, title: "Otto" })), ["Otto"]);
});

test("a chat without a name ends at the agent: no arrow with nothing after it", () => {
  const who = { id: "agt_o", name: "Otto" };
  for (const title of ["Otto", "New chat"]) {
    const c = convPath(pane({ withAgent: who, title }), undefined, 0);
    const html = pathHtml(c.steps, c.after, true);
    assert.equal(html.split("x7-sep").length - 1, 1, html);
    assert.ok(html.endsWith("</button></nav>") && html.includes("Otto</bdi></button></nav>"), html);
  }
});

test("your one chat with an agent is only their name, with the list of its threads after it", () => {
  const c = convPath(pane({ withAgent: { id: "agt_o", name: "Otto", main: true }, title: "Otto" }), undefined, 0);
  assert.deepEqual([c.steps.map((x) => x.name), c.after], [["Otto"], "with:agt_o"]);
});

const facts: RowFacts = {
  projects: [project],
  chats: [
    { id: "m", title: "x", projectId: "prj_1", mainOf: "prj_1", agents: ["agt_o"] },
    { id: "c2", title: "Old test", projectId: "prj_1", agents: [] },
    { id: "d", title: "New chat", agents: ["agt_o"] },
  ] as unknown as RowFacts["chats"],
  working: ["c2"],
  asks: [],
  theirs: { main: "d", threads: [{ id: "f", title: "Shipped", state: "done" }, { id: "o", title: "Idea", state: "open" }, { id: "n", title: "Pick a date", state: "needs" }, { id: "w", title: "Draft", state: "working" }] },
  visited: [],
  places: [{ kind: "files", name: "Files", icon: "folder" }],
  at: { project: "calls", chat: "c2" },
};

test("the arrows list what this person was given and nothing else, and mark where they are", () => {
  assert.deepEqual(pathRows("in:calls", facts).map((r) => [r.name, r.view, r.here ?? false]), [["Main chat", "m", false], ["Old test", "c2", true]]);
  assert.deepEqual(pathRows("root", facts).map((r) => r.name), ["Book 10 demo calls", "Files"]);
  assert.deepEqual(pathRows("in:gone", facts), []);
  const theirs = pathRows("with:agt_o", { ...facts, at: { chat: "c:o" } });
  assert.deepEqual(theirs.map((r) => [r.id, r.group ?? "", r.here ?? false]), [["d", "", false], ["n", "", false], ["w", "", false], ["o", "", true], ["f", "Finished", false]]);
  assert.deepEqual(pathRows("with:agt_o", { ...facts, theirs: undefined }), []);
});

test("a name from data is only words, and the last name is marked as where the person is", () => {
  const html = pathHtml([{ name: "<b>x</b>", menu: "root" }, { name: "Here", menu: "in:a" }]);
  assert.ok(!html.includes("<b>x"), html);
  assert.equal(html.split("aria-current").length - 1, 1);
});
