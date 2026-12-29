// The window rules, on the plain model (no browser): two at most, a conversation stays, nothing is closed for the person, either side can fill the stage.
import assert from "node:assert/strict";
import test from "node:test";
import { registry } from "../registry.ts";
import { placeOf, targetOf } from "./place.ts";
import { backToFiles, closePane, closeTab, fill, isSolo, newStage, openPane, paneFor, SCREENS, swapIn, toggleSide, toggleWall } from "./stage.ts";
import type { Pane, Stage } from "./stage.ts";
import { createSampleProvider } from "../provider/sample.ts";
import { sample } from "./sample.ts";
import type { Project } from "./types.ts";

const projects = (await createSampleProvider(sample).get("shell.projects")) as Project[];
const open = (st: Stage, kind: string, id?: string) => {
  const p = paneFor({ kind, id }, projects);
  assert.ok(p, `${kind} ${id} opens a window`);
  return openPane(st, p);
};
const keys = (st: Stage) => st.panes.map((p) => p.key);
const tabs = (st: Stage) => st.tabs.map((p) => p.key);

test("a project opens as one conversation window with the focus", () => {
  const st = newStage();
  assert.equal(open(st, "project", "calls"), 0);
  assert.deepEqual(keys(st), ["room.calls"]);
  assert.equal(st.focus, 0);
  assert.equal(st.panes[0]?.conv, true);
});

test("a tool opens beside the conversation: chat on the left, the resource on the right", () => {
  const st = newStage();
  open(st, "project", "calls");
  assert.equal(open(st, "work", "calls"), 1);
  assert.deepEqual(keys(st), ["room.calls", "work.calls"]);
  assert.equal(st.panes[1]?.surface, "work");
  assert.equal(st.panes[1]?.project, "calls");
});

test("never more than two windows: a third thing is a tab on the right, beside the chat, and the one before it stays a tab", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "work", "calls");
  open(st, "mail");
  assert.deepEqual(keys(st), ["room.calls", "mail"]);
  assert.deepEqual(tabs(st), ["work.calls", "mail"]);
  assert.deepEqual(st.shelf.map((p) => p.key), []);
});

test("another conversation has its own tabs, and going back brings the first one's back as they were", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "work", "calls");
  open(st, "project", "ads");
  assert.deepEqual(keys(st), ["room.ads"]);
  assert.deepEqual(tabs(st), []);
  assert.deepEqual(st.shelf.map((p) => p.key), ["room.calls"]);
  open(st, "project", "calls");
  assert.deepEqual(keys(st), ["room.calls", "work.calls"]);
  assert.deepEqual(tabs(st), ["work.calls"]);
});

test("opening what is already open focuses it and adds nothing", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "mail");
  assert.equal(open(st, "project", "calls"), 0);
  assert.equal(st.panes.length, 2);
  assert.equal(st.focus, 0);
});

test("hiding the right side keeps its tabs, and showing it brings back the one that was in front", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "work", "calls");
  open(st, "mail");
  open(st, "work", "calls");
  toggleSide(st);
  assert.deepEqual(keys(st), ["room.calls"]);
  assert.deepEqual(tabs(st), ["work.calls", "mail"]);
  toggleSide(st);
  assert.deepEqual(keys(st), ["room.calls", "work.calls"]);
});

test("closing a tab shows its neighbour; closing the last one gives the chat the whole width", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "work", "calls");
  open(st, "mail");
  closeTab(st, "mail");
  assert.deepEqual(keys(st), ["room.calls", "work.calls"]);
  closePane(st, 1);
  assert.deepEqual(keys(st), ["room.calls"]);
  assert.deepEqual(tabs(st), []);
  closePane(st, 0);
  assert.equal(st.panes.length, 0);
  assert.equal(st.focus, null);
  assert.equal(st.wallOver, false);
});

test("what an agent opens while the person reads something waits as a tab marked new", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "work", "calls");
  assert.equal(openPane(st, paneFor({ kind: "mail" }, projects) as Pane, { agent: true }), -1);
  assert.deepEqual(keys(st), ["room.calls", "work.calls"]);
  assert.deepEqual(st.tabs.map((p) => [p.key, p.fresh === true]), [["work.calls", false], ["mail", true]]);
  open(st, "mail");
  assert.deepEqual(keys(st), ["room.calls", "mail"]);
  assert.equal(st.tabs.some((p) => p.fresh), false);
});

test("an agent's thing shows when nothing is beside the chat, and waits when the person hid the side", () => {
  const st = newStage();
  open(st, "project", "calls");
  assert.equal(openPane(st, paneFor({ kind: "mail" }, projects) as Pane, { agent: true }), 1);
  toggleSide(st);
  assert.equal(openPane(st, paneFor({ kind: "work", id: "calls" }, projects) as Pane, { agent: true }), -1);
  assert.deepEqual(keys(st), ["room.calls"]);
});

test("either side can fill the stage; the other goes aside and comes back in the same order", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "work", "calls");
  fill(st, 1);
  assert.deepEqual(keys(st), ["work.calls"]);
  assert.equal(isSolo(st), true);
  assert.deepEqual(st.shelf.map((p) => p.key), ["room.calls"]);
  fill(st, 0);
  assert.deepEqual(keys(st), ["room.calls", "work.calls"]);
  assert.equal(isSolo(st), false);
  assert.equal(st.shelf.length, 0);
});

test("the wall comes over the windows and goes away; with no window it is just showing", () => {
  const st = newStage();
  toggleWall(st);
  assert.equal(st.wallOver, false);
  open(st, "project", "calls");
  toggleWall(st);
  assert.equal(st.wallOver, true);
  toggleWall(st);
  assert.equal(st.wallOver, false);
  toggleWall(st, true);
  open(st, "mail");
  assert.equal(st.wallOver, false, "opening something shows it");
});

test("the shelf keeps at most eight", () => {
  const st = newStage();
  for (const p of projects) open(st, "project", p.id);
  for (let i = 0; i < 12; i++) {
    const pane = paneFor({ kind: "library", id: String(i) }, projects);
    assert.ok(pane);
    openPane(st, pane);
    open(st, "project", "calls");
  }
  assert.ok(st.shelf.length <= 8);
});

test("a name with no screen opens no window (it would be a page with that one word on it), and neither does an unknown project", () => {
  assert.equal(paneFor({ kind: "project", id: "nope" }, projects), null);
  assert.equal(paneFor({ kind: "bank-rules" }, projects), null);
});

test("a chat with a person or an agent is a conversation window with its own key", () => {
  const p = paneFor({ kind: "chat", id: "sam", title: "Sam Ortiz" }, projects);
  assert.equal(p?.conv, true);
  assert.equal(p?.key, "room.c:sam");
  assert.equal(p?.title, "Sam Ortiz");
  assert.equal(paneFor({ kind: "chat" }, projects), null);
});

test("back to a thing that is not on screen: it comes to the front on the right, beside the chat", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "mail");
  const calls = paneFor({ kind: "project", id: "calls" }, projects);
  assert.ok(calls);
  swapIn(st, paneFor({ kind: "work", id: "calls" }, projects) as Pane);
  assert.deepEqual(keys(st), ["room.calls", "work.calls"]);
  assert.deepEqual(tabs(st), ["mail", "work.calls"]);
  swapIn(st, calls);
  assert.equal(st.focus, 0, "one that is on screen just gets the focus");
  assert.equal(st.panes.length, 2);
});

test("every window remembers how to open it again", () => {
  assert.deepEqual(paneFor({ kind: "project", id: "ads" }, projects)?.target, { kind: "project", id: "ads" });
  assert.deepEqual(paneFor({ kind: "mail" }, projects)?.target, { kind: "mail", id: undefined, view: undefined });
});

test("a huddle opens beside its chat, on the live huddle screen", () => {
  const p = paneFor({ kind: "huddle", id: "thr_1", view: "huddle" }, projects);
  assert.ok(p);
  assert.deepEqual([p.surface, p.id, p.view, p.title], ["huddle", "thr_1", "huddle", "Huddle"]);
});

test("back from a list leaves one Files window, inside Company, and no list", () => {
  const st = newStage();
  open(st, "files");
  open(st, "data", "customers");
  backToFiles(st, "data.customers");
  open(st, "files", "company");
  assert.deepEqual(keys(st), ["files.company"]);
  assert.deepEqual(st.shelf.map((p) => p.key), []);
});

test("back from a list beside a chat keeps the chat", () => {
  const st = newStage();
  open(st, "project", "calls");
  open(st, "data", "customers");
  backToFiles(st, "data.customers");
  open(st, "files", "company");
  assert.deepEqual(keys(st), ["room.calls", "files.company"]);
});

test("a thing with no screen opens no window, and the two that have one under another name open it", () => {
  for (const kind of ["calls", "know", "gallery", "yours", "template", "sessions"]) assert.equal(paneFor({ kind }, projects), null, kind);
  assert.equal(paneFor({ kind: "apps", id: "apps" }, projects)?.surface, "app");
  const ai = paneFor({ kind: "sys", id: "ai" }, projects);
  assert.deepEqual([ai?.surface, ai?.view], ["settings", "ai"]);
  assert.equal(paneFor({ kind: "ledger" }, projects)?.view, "ledger");
});

test("Settings, AI accounts opens from the chat card, on the list or on one account, in the address too", () => {
  const plain = paneFor({ kind: "settings", id: "ai" }, projects);
  assert.deepEqual([plain?.key, plain?.surface, plain?.id, plain?.at], ["settings.ai", "settings", "ai", undefined]);
  assert.equal(placeOf(plain), "w/settings/ai");
  const p = paneFor({ kind: "settings", id: "ai", at: "prv_key1" }, projects);
  assert.deepEqual([p?.key, p?.surface, p?.view, p?.id, p?.at], ["settings.ai", "settings", undefined, "ai", "prv_key1"]);
  assert.equal(placeOf(p), "w/settings/ai/at/prv_key1");
  const again = targetOf("w/settings/ai/at/prv_key1");
  assert.deepEqual([again?.kind, again?.id, again?.at], ["settings", "ai", "prv_key1"]);
  const back = paneFor(again!, projects);
  assert.deepEqual([back?.key, back?.surface, back?.view, back?.id, back?.at], ["settings.ai", "settings", undefined, "ai", "prv_key1"]);
});

test("the shell's list of screens is the registry's", () => {
  assert.deepEqual([...SCREENS].sort(), registry.names().sort());
});
