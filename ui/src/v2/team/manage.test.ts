// What a member sees on an agent they may not look after, and the face the rest of the product draws.
import test from "node:test";
import assert from "node:assert/strict";
import { recipe } from "../faces/shapes.ts";
import { recipeOf } from "../../../../lib/faces.ts";
import { maps } from "./live.ts";
import { loadEveryone } from "./model.ts";
import type { Everyone, Sheet } from "./model.ts";
import { agentHtml } from "./profile.ts";
import { noWork } from "./work.ts";

const who = { id: "agt_kit", name: "Kit", role: "Developer", face: "f.drop.rose.cap", ownerId: "usr_olivia", status: "asleep", outside: false, assistant: false, computer: false, tools: { allowed: [], denied: [] }, vaultKeys: [] };
const sheet: Sheet = { who, lines: [{ act: "send", title: "Send email", asks: true }], skills: [], taught: [], chats: [] };
const everyone: Everyone = { members: [who], people: [], me: "usr_maya", admin: false };
const page = (manage: boolean): string => agentHtml(sheet, everyone, { tab: "about", now: 0, me: "usr_maya", manage, asking: false, editing: "", teams: [], work: noWork() });

test("a member who may not look after an agent is offered no change, and is told nothing about what it was taught", () => {
  const seen = page(false);
  for (const a of ["pause", "ask", "line", "edit", "forget"]) assert.doesNotMatch(seen, new RegExp(`data-a="${a}"`), a);
  assert.doesNotMatch(seen, /What you taught|Nothing yet\./);
  assert.match(seen, /Send email/);
  assert.match(page(true), /data-a="pause"[\s\S]*data-a="ask"/);
});

test("an owner or admin may look after any agent, a member may not", async () => {
  const as = async (role: string): Promise<boolean> => (await loadEveryone({ get: async (q: string) => (q === "team.list" ? { members: [] } : q === "team.account" ? { role } : null) } as never)).admin;
  assert.deepEqual(await Promise.all(["Owner", "Admin", "Member", ""].map(as)), [true, true, false, false]);
});

test("once the agents are read, an agent id draws the face that is saved for it", () => {
  maps.get!["team.list"]!.out!({ agents: [{ agentId: "agt_ona", name: "Ona", face: "f.wavy.moss.cap", ownerId: "u", status: "asleep", runtime: "vyre", kind: "agent" }] });
  assert.deepEqual(recipe("agt_ona"), recipeOf("f.wavy.moss.cap"));
});

test("two models with one name are shown by their ids, the others by their names", () => {
  const models = ["gpt-4o", "gpt-4o-mini", "claude-sonnet-4", "claude-sonnet-4-20250514"].map((id) => ({ id }));
  const html = agentHtml(sheet, everyone, { tab: "about", now: 0, me: "usr_maya", manage: true, asking: false, editing: "model", models: models as never, teams: [], work: noWork() });
  const shown = [...html.matchAll(/data-a="model" data-id="[^"]*" aria-pressed="[a-z]+">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(shown, ["The usual model", "GPT-4o", "GPT-4o Mini", "claude-sonnet-4", "claude-sonnet-4-20250514"]);
});
