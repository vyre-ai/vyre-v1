// Start on a phone: in the message that wrote the goal, above the message box, and on the goal page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { makeClick, type Host } from "./click.ts";
import { viewDoor } from "./door.ts";
import { maps } from "./live.ts";
import { viewProject } from "./project.ts";
import { viewThread } from "./threads.ts";
import type { ProjectState, Thread } from "./types.ts";

const thread = (messages: Thread["messages"], drafts?: Thread["drafts"]): Thread => ({ project: { id: "gol_1", n: "Demo calls" }, thread: { id: "th1", n: "Main chat", who: ["agt_q"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages, ...(drafts ? { drafts } : {}) });
const wrote: Thread["messages"] = [{ k: "m", by: "agt_q", at: "", t: "I wrote the plan.", goal: "gol_1" }];
const starts = (html: string): number => (html.match(/data-a="goalstart"/g) ?? []).length;

test("the message that wrote a drafted goal has Start and Open goal", () => {
  const html = viewThread(thread(wrote, { gol_1: [] }), {}, "");
  assert.match(html, /<button[^>]*data-a="goalstart"[^>]*data-id="gol_1"[^>]*>Start</);
  assert.match(html, /data-a="goal"[^>]*>Open goal</);
  assert.equal(starts(html), 1);
});

test("an empty chat of a drafted goal says so above the message box, with Start", () => {
  const html = viewThread(thread([], { gol_1: [] }), {}, "");
  assert.match(html, /This is a draft\. Nothing runs yet\./);
  assert.equal(starts(html), 1);
});

test("who may not start it sees no button, and a goal that runs says nothing", () => {
  const no = viewThread(thread(wrote, { gol_1: false }), {}, "");
  assert.match(no, /This is a draft\. Nothing runs yet\./);
  assert.equal(starts(no), 0);
  const runs = viewThread(thread(wrote), {}, "");
  assert.doesNotMatch(runs, /This is a draft/);
  assert.equal(starts(runs), 0);
});

const MAY = ["Send anything to anyone, noted as \"Weekly <letter>\""];
const SAYS = /Start also allows this without asking: Send anything to anyone, noted as &quot;Weekly &lt;letter&gt;&quot;\. A new address or link still asks you first\./g;

test("beside every Start on a phone stands what it allows, once, and it is only text", () => {
  for (const messages of [wrote, []]) {
    const html = viewThread(thread(messages, { gol_1: MAY }), {}, "");
    assert.equal(html.match(SAYS)?.length, 1);
    assert.equal(starts(html), 1);
  }
  assert.doesNotMatch(viewThread(thread(wrote, { gol_1: false }), {}, ""), /also allows/);
  assert.doesNotMatch(viewThread(thread([], { gol_1: [] }), {}, ""), /also allows/);
  const d: ProjectState = { id: "gol_1", n: "Demo calls", lead: "agt_q", me: "usr_me", team: [], overview: [], draft: true, allows: MAY };
  const ui = { tab: "overview", piece: "" } as unknown as Parameters<typeof viewProject>[3];
  assert.equal(viewProject(d, [], { questions: [], decisions: [], facts: [] }, ui).match(SAYS)?.length, 1);
});

test("the goal page on a phone has Start while it is a draft", () => {
  const d: ProjectState = { id: "gol_1", n: "Demo calls", lead: "agt_q", me: "usr_me", team: [], overview: [] };
  const ui = { tab: "overview", piece: "" } as unknown as Parameters<typeof viewProject>[3];
  const board = { questions: [], decisions: [], facts: [] };
  assert.equal(starts(viewProject({ ...d, draft: true }, [], board, ui)), 1);
  assert.equal(starts(viewProject(d, [], board, ui)), 0);
});

test("Start on a phone asks the server to start that goal", async () => {
  const calls: unknown[] = [];
  await createLiveProvider({ call: async (cap: string, input: unknown) => (calls.push({ cap, input }), {}) }, maps, createTestClock()).act("phone.goalStart", { id: "gol_1" });
  assert.deepEqual(calls, [{ cap: "goals.confirm", input: { goalId: "gol_1" } }]);
});

test("a refused Start says why", async () => {
  const b = { dataset: { a: "goalstart", id: "gol_1" }, setAttribute: () => undefined };
  const u = { note: "" };
  const data = { act: async () => Promise.reject(Object.assign(new Error("no"), { sentence: "Only the owner starts a goal." })), get: async () => null };
  await new Promise<void>((done) => {
    const h = { el: { contains: () => true }, ctx: () => ({ id: "gol_1:th1", data }), D: {}, u, undoCancel: {}, render: done, view: () => "thread" } as unknown as Host;
    makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  });
  assert.equal(u.note, "Only the owner starts a goal.");
});

test("the draft line has a style name of its own, so no page rule stretches it over the chat", () => {
  const d: ProjectState = { id: "gol_1", n: "Demo calls", lead: "agt_q", me: "usr_me", team: [], overview: [], draft: true };
  const ui = { tab: "overview", piece: "" } as unknown as Parameters<typeof viewProject>[3];
  const css = readFileSync(new URL("./phone.css", import.meta.url), "utf8");
  const door = viewDoor({ title: "", text: "", buttons: [] } as unknown as Parameters<typeof viewDoor>[0], "");
  const pages = [viewThread(thread([], { gol_1: [] }), {}, ""), viewProject(d, [], { questions: [], decisions: [], facts: [] }, ui)];
  for (const html of pages) {
    const name = /<div class="([\w-]+)[^"]*"[^>]*><span>This is a draft\./.exec(html)?.[1];
    assert.ok(name, "the draft line is there");
    assert.doesNotMatch(door, new RegExp(`class="(?:[^"]* )?${name}[ "]`), `the sign-in page uses "${name}" too`);
    const full = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((r) => new RegExp(`\\.${name}(?![\\w-])`).test(r[1] ?? "") && /inset:0/.test(r[2] ?? ""));
    assert.deepEqual(full.map((r) => r[1]?.trim()), [], `"${name}" also covers a whole screen`);
  }
});

test("Open goal on a phone opens the goal page, not the list of chats", () => {
  const opened: unknown[] = [];
  const b = { dataset: { a: "goal", id: "gol_1" }, setAttribute: () => undefined };
  const h = { el: { contains: () => true }, ctx: () => ({ id: "gol_1:th1", onOpen: (t: unknown) => opened.push(t) }), D: {}, u: { note: "" }, undoCancel: {}, render: () => undefined, view: () => "thread" } as unknown as Host;
  makeClick(h)({ target: { closest: () => b } } as unknown as MouseEvent);
  assert.deepEqual(opened, [{ kind: "goal", id: "gol_1" }]);
});
