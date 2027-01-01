// The "Opened" line names what opened: asked with the reader's own rights, and only the kind of thing when they may not know.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { LiveClient } from "../provider/types.ts";
import { openedOf, withNames } from "./openline.ts";
import type { Message } from "./queries.ts";

const line = (targetId: string, over: Record<string, unknown> = {}): Message =>
  ({ k: "line", id: "m_" + targetId, day: "", at: "", ts: 1, text: "Opened a tab", ...openedOf({ targetType: "x", targetId, title: targetId, ...over }) }) as Message;

const client = (names: Record<string, unknown>, asked: string[] = []): LiveClient =>
  ({ call: (cap: string) => (asked.push(cap), names[cap] ? Promise.resolve(names[cap]) : Promise.reject(new Error("not yours"))) }) as unknown as LiveClient;

const said = async (c: LiveClient, ...m: Message[]) => (await withNames(c, m)).map((x) => (x.k === "line" ? x.text : ""));

test("a task, project, goal, chat, agent, file and page are each called by their own name", async () => {
  const c = client({
    "tasks.get": { task: { title: "Call the baker" } },
    "projects.get": { project: { title: "New shop" } },
    "goals.get": { goal: { title: "Ten orders a day" } },
    "threads.get": { thread: { title: "Suppliers" } },
    "agents.get": { agent: { name: "Mira" } },
    "files.get": { file: { name: "Leads.xlsx" } },
    "sites.get": { site: { name: "Price list" } },
  });
  assert.deepEqual(
    await said(c, line("tsk_000001"), line("prj_000001"), line("gol_000001"), line("thr_000001"), line("agt_000001"), line("fil_000001"), line("sit_000001")),
    ["Opened Call the baker", "Opened New shop", "Opened Ten orders a day", "Opened Suppliers", "Opened Mira", "Opened Leads.xlsx", "Opened Price list"],
  );
});

test("someone who may not open it, or a chat with no name, reads the kind of thing and never the id", async () => {
  const c = client({ "threads.get": { thread: {} } });
  assert.deepEqual(await said(c, line("tsk_000002"), line("sit_000002"), line("thr_000002"), line("prj_000002", { closed: true })), ["Opened a task", "Opened a page", "Opened a chat", "Closed a project"]);
});

test("a name the agent gave is kept and nothing is asked", async () => {
  const asked: string[] = [];
  const named = { ...line("tsk_000003"), text: "Opened Menu", open: { kind: "task", id: "tsk_000003", title: "Menu" } } as Message;
  assert.deepEqual(await said(client({}, asked), named), ["Opened Menu"]);
  assert.deepEqual(asked, []);
});
