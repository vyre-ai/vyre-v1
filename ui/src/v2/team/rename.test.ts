// An agent whose name is its own description, cut off, is offered a short one. Nothing is renamed until it is pressed.
import test from "node:test";
import assert from "node:assert/strict";
import { agentHtml } from "./profile.ts";
import type { Look } from "./profile.ts";
import type { Everyone, Sheet } from "./model.ts";

const CUT = "Use for recording transactions, reconciling accounts and kee";
const sheet = (name: string): Sheet =>
  ({ who: { id: "a", name, role: `${CUT}ping the books`, face: "f", status: "idle", assistant: false, computer: false, tools: { allowed: [], denied: [] }, vaultKeys: [] }, chats: [], lines: [], skills: [], taught: [] }) as never;
const everyone = { members: [{ name: CUT }], people: [] } as unknown as Everyone;
const look = (manage: boolean): Look => ({ manage, me: "u", tab: "threads", now: 0, editing: "", asking: false, teams: [], models: [] }) as never;

test("a name that is a cut description is offered a short one, to whoever may change it", () => {
  const html = agentHtml(sheet(CUT), everyone, look(true));
  assert.match(html, /data-a="rename" data-name="Bookkeeper">Rename to Bookkeeper</);
  assert.doesNotMatch(agentHtml(sheet(CUT), everyone, look(false)), /data-a="rename"/);
  assert.doesNotMatch(agentHtml(sheet("Dex"), everyone, look(true)), /data-a="rename"/);
});
