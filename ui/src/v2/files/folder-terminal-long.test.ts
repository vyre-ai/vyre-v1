// A chat from the terminal that can not be read whole still comes in, and the person is told what stayed behind, on the line that stays while the chat opens.
import test from "node:test";
import assert from "node:assert/strict";
import { leftNotes, tell } from "../coming.ts";
import { createTerminalChats } from "./folder-terminal.ts";

const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(ok());
};

test("bringing in a chat that is not whole says which dates did not come", async () => {
  const source = { provider: "claude", sessionId: "s1", sessionKey: "claude:s1", cwd: "/w/site", title: "Fix the menu" };
  (globalThis as { __TAURI__?: unknown }).__TAURI__ = {
    core: { invoke: async (cmd: string) => (cmd === "discover_session_sources" ? [source] : { source, text: JSON.stringify({ type: "user", timestamp: "2026-12-15T09:00:00Z", message: { role: "user", content: "Fix the menu" } }), leftOut: [{ reason: "oldest", to: "2026-12-03T09:00:00.000Z" }] }) },
  };
  const data = {
    get: (q: string) => (q === "files.place.oldChats" ? {} : q === "session.space" ? { id: "spc_1" } : { agentId: "agt_a" }),
    act: async (a: string) => (a === "files.place.bringChat" ? { sessions: [{ conversationId: "conv_1" }] } : { threadId: "th_new" }),
  };
  let opened = false;
  let press: (e: unknown) => void = () => {};
  const el = { innerHTML: "", addEventListener: (_: string, fn: (e: unknown) => void) => void (press = fn) };
  const chats = createTerminalChats({ ctx: () => ({ data, now: () => 1_800_000_000_000, onOpen: () => void (opened = true) }) as never, changed: () => {} });
  chats.seat(el as never, "/w/site");
  await until(() => chats.has());
  const on = (t: string) => ({ target: { closest: () => ({ dataset: { t, id: source.sessionKey } }) } });
  press(on("ask"));
  press(on("bring"));
  await until(() => opened);
  // the old chats that are still coming write their own line over and over: the note is not on it
  tell({ total: 3, in: 1, state: "running", missed: [], again: () => {} });
  assert.deepEqual(leftNotes(), ["Fix the menu: Older messages up to 3 Dec 2026 did not come in."]);
});
