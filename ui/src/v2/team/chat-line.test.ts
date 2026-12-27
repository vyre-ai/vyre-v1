// The line under a chat on an agent page says who wrote it, unless the agent itself did.
import test from "node:test";
import assert from "node:assert/strict";
import { chatsOf } from "./live.ts";
import type { Everyone, Sheet } from "./model.ts";
import { agentHtml } from "./profile.ts";
import { noWork } from "./work.ts";

const agent = (id: string, name: string) => ({ id, name, role: "Developer", face: "f.drop.rose.cap", ownerId: "usr_me", status: "asleep" as const, outside: false, assistant: false, computer: false, tools: { allowed: [], denied: [] }, vaultKeys: [] });
const who = agent("agt_book", "Bookkeeper");
const everyone: Everyone = { members: [who, agent("agt_pix", "Pixel")], people: [{ id: "usr_me", name: "Ivan" }, { id: "usr_o", name: "Olivia Chen" }] as Everyone["people"], me: "usr_me", admin: false };

const lineFor = (previewBy: string | undefined): string => {
  const row = { threadId: "t", title: "Invoices", preview: "I draw the button in green", ...(previewBy ? { previewBy } : {}), lastAt: 1, agents: [who.id], working: false, projectId: "p" };
  const sheet: Sheet = { who, lines: [], skills: [], taught: [], projects: [], chats: chatsOf({ starred: [], today: [row], yesterday: [], earlier: [] }, { id: who.id }).chats };
  const html = agentHtml(sheet, everyone, { tab: "threads", now: 2, me: "usr_me", manage: false, asking: false, editing: "", teams: [], work: noWork() });
  return /data-id="t"[^>]*><span class="tx2"><b>Invoices<\/b><span>([^<]*)<\/span>/.exec(html)![1]!;
};

test("another agent's words carry its name, mine say You, a person's carry their first name", () => {
  assert.equal(lineFor("agt_pix"), "Pixel: I draw the button in green");
  assert.equal(lineFor("usr_me"), "You: I draw the button in green");
  assert.equal(lineFor("usr_o"), "Olivia: I draw the button in green");
});

test("the agent's own words, and a writer nobody here knows, stand alone", () => {
  assert.equal(lineFor(who.id), "I draw the button in green");
  assert.equal(lineFor("svc_clock"), "I draw the button in green");
  assert.equal(lineFor(undefined), "I draw the button in green");
});
