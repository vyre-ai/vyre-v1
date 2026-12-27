// The places the Forum and Files open from: tabs on Home, and the Forum button in a project window.
import assert from "node:assert/strict";
import test from "node:test";
import { paneFor, newStage, openPane } from "./stage.ts";
import { wallHtml } from "./view.ts";
import { headHtml } from "./windows.ts";
import { createSampleProvider } from "../provider/sample.ts";
import { sample } from "./sample.ts";
import type { Project } from "./types.ts";

const projects = (await createSampleProvider(sample).get("shell.projects")) as Project[];
const forumButton = (html: string): string | undefined => /<button[^>]*data-k="forum"[^>]*>/.exec(html)?.[0];

test("Home has a Forum tab", () => {
  const html = wallHtml({ projects, screens: [{ name: "Work", items: [] }], screen: 0, openAsk: null });
  assert.match(forumButton(html) ?? "", /data-act="open-tool"/);
});

test("a project window has a Forum button that opens that project\x27s Forum", () => {
  const first = projects[0] as Project;
  const stage = newStage();
  const room = paneFor({ kind: "project", id: first.id }, projects);
  assert.ok(room);
  openPane(stage, room);
  assert.ok(forumButton(headHtml(room, { i: 0, stage, project: first }))?.includes(`data-p="${first.id}"`));
  const forum = paneFor({ kind: "forum", id: first.id }, projects);
  assert.deepEqual([forum?.surface, forum?.id, forum?.title, forum?.project], ["forum", first.id, "Forum", first.id]);
});

test("a chat with a person has no Forum button", () => {
  const chat = paneFor({ kind: "chat", id: "sam", title: "Sam" }, projects);
  assert.ok(chat);
  assert.equal(forumButton(headHtml(chat, { i: 0, stage: newStage(), project: undefined })), undefined);
});

test("Home has a Files tab, after the Forum tab", () => {
  const html = wallHtml({ projects, screens: [{ name: "Work", items: [] }], screen: 0, openAsk: null });
  assert.match(html, /data-k="forum">Forum<\/button><button data-act="open-tool" data-k="files">Files<\/button>/);
});

test("a chat opened at a message is told which one, and the words that found it", () => {
  const pane = paneFor({ kind: "chat", id: "thr_1", title: "Plan", at: "msg_7", find: "clinic" }, projects);
  assert.deepEqual(pane?.spot, { at: "msg_7", q: "clinic" });
  assert.equal(pane?.at, undefined, "not a thing inside the window: the chat itself");
  assert.equal(paneFor({ kind: "chat", id: "thr_1", title: "Plan" }, projects)?.spot, undefined);
});
