// The words in the message box of an agent's own chat say where the talk is: a fresh one, one to go on with, one the agent is working in.
import test from "node:test";
import assert from "node:assert/strict";
import { firstName, placeholderFor } from "./view.ts";
import { boot } from "./test-boot.ts";

test("an agent's own chat: go on with its topic, tell it something while it works, message it when it is new", async () => {
  const { room } = await boot({ id: "c:v3" });
  const view = room.state.view!;
  delete view.live;
  delete (room.state as { live?: unknown }).live;
  assert.equal(placeholderFor(room.state), "Go on with Version 3 copy");
  view.live = { by: room.state.composer!.lead } as NonNullable<typeof view.live>;
  assert.equal(placeholderFor(room.state), "Tell Mira something while it works");
  delete view.live;
  view.messages = [];
  assert.equal(placeholderFor(room.state), "Message Mira");
});

test("a name of more than one word is said whole, and only a very long one is cut with dots", async () => {
  const { room } = await boot({ id: "c:v3" });
  const view = room.state.view!;
  delete (room.state as { live?: unknown }).live;
  const lead = room.state.composer!.lead!;
  const named = (name: string) => room.state.people.set(lead, { ...room.state.people.get(lead)!, name });
  named("Ivan\u2019s Assistant");
  view.live = { by: lead } as NonNullable<typeof view.live>;
  assert.equal(placeholderFor(room.state), "Tell Ivan\u2019s Assistant something while it works");
  delete view.live;
  view.messages = [];
  assert.equal(placeholderFor(room.state), "Message Ivan\u2019s Assistant");
  named("Use for recording transactions, reconciling accounts and keeping the books");
  assert.equal(placeholderFor(room.state), "Message Use for recording transaction\u2026");
});

test("a chat that is only named after its agent has no topic to go on with", async () => {
  const { room } = await boot({ id: "c:v3" });
  delete room.state.view!.live;
  delete (room.state as { live?: unknown }).live;
  const lead = room.state.composer!.lead!;
  room.state.people.set(lead, { ...room.state.people.get(lead)!, name: "Ivan\u2019s Assistant" });
  room.state.head!.thread.name = "Ivan\u2019s Assistant";
  assert.equal(placeholderFor(room.state), "Message Ivan\u2019s Assistant");
});

test("the lines beside the box name an agent whole, and a person by the first name", async () => {
  const { room } = await boot({ id: "c:v3" });
  const lead = room.state.composer!.lead!;
  const set = (agent: boolean) => room.state.people.set(lead, { ...room.state.people.get(lead)!, name: "Ivan\u2019s Assistant", agent });
  set(true);
  assert.equal(firstName(room.state, lead), "Ivan\u2019s Assistant");
  set(false);
  assert.equal(firstName(room.state, lead), "Ivan\u2019s");
});
