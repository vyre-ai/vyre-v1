// Old chats in Settings: what is offered to whom, and that an export file's chats go in only after the person says so.
import test from "node:test";
import assert from "node:assert/strict";
import { flush } from "../start/test-dom.ts";
import { makeChats } from "./chats.ts";

const EXPORT_JSON = JSON.stringify([{ uuid: "c1", name: "Invoice", created_at: "2026-03-01T10:00:00Z", chat_messages: [{ uuid: "x", sender: "human", text: "Write an invoice", created_at: "2026-03-01T10:00:00Z" }] }]);

function part(space: unknown, file: Blob | null) {
  const sent: { provider: string }[] = [];
  const chats = makeChats({
    ask: async (n: string) => (n === "settings.chats-space" ? space : null),
    act: async (n: string, i: { provider: string }) => { assert.equal(n, "settings.chats-import"); sent.push(i); return {}; },
    redraw: () => {}, flash: () => {}, L: (t: string) => `<p>${t}</p>`, btn: (t: string, a: string) => `<button data-a="${a}">${t}</button>`,
  }, async () => file);
  return { chats, sent };
}
const settle = async () => { for (let i = 0; i < 400; i++) await flush(); };

test("a personal space brings the chats of an export file after a second press", async () => {
  const { chats, sent } = part({ sessions: [] }, new Blob([EXPORT_JSON]));
  await chats.load();
  assert.match(chats.html(), /oc-export"/);
  chats.press("export", "");
  await settle();
  assert.match(chats.html(), /1 chat from Claude\./);
  assert.equal(sent.length, 0);
  chats.press("export-bring", "");
  await settle();
  assert.deepEqual(sent.map((s) => s.provider), ["claude_ai"]);
  assert.match(chats.html(), /coming in/);
});

test("a company space, or a person who may not look, is offered nothing", async () => {
  for (const space of [{ sessions: [], personalOnly: true }, null]) {
    const { chats } = part(space, null);
    await chats.load();
    assert.equal(chats.html(), "");
  }
});

test("a file that is not an export says why", async () => {
  const { chats } = part({ sessions: [] }, new Blob(["hello"]));
  await chats.load();
  chats.press("export", "");
  await settle();
  assert.match(chats.html(), /oc-export"/);
  assert.equal(chats.html().split("<p>").length, 3);
});
