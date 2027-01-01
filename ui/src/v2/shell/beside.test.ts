// What an agent may see and put away beside its chat.
import assert from "node:assert/strict";
import { test } from "node:test";
import { besideChat, closeBeside, openPane, paneFor } from "./stage.ts";
import type { Stage } from "./stage.ts";

const stage = (): Stage => ({ panes: [], shelf: [], tabs: [], kept: {}, focus: null, last: null, wallOver: false, soloBack: null }) as unknown as Stage;
const pane = (kind: string, id: string, title = "") => paneFor({ kind, id, title } as never, [])!;

test("an agent sees what is beside its chat and closes only what it opened", () => {
  const st = stage();
  const chat = pane("chat", "thr_one123456", "Ledger");
  openPane(st, chat);
  openPane(st, pane("file", "fil_mine123456", "Mine.pdf"));
  openPane(st, pane("file", "fil_agent123456", "Agent.pdf"), { agent: true, from: chat.key });
  assert.deepEqual(
    besideChat(st, chat.key).map((b) => [b.targetId, b.byAgent ?? false]),
    [["fil_mine123456", false], ["fil_agent123456", true]],
  );
  assert.equal(closeBeside(st, chat.key, "fil_mine123456"), false);
  assert.equal(closeBeside(st, chat.key, "fil_agent123456"), true);
  assert.deepEqual(besideChat(st, chat.key).map((b) => b.targetId), ["fil_mine123456"]);
});

test("what another chat\x27s agent opened is not this one\x27s to close", () => {
  const st = stage();
  const chat = pane("chat", "thr_one123456", "Ledger");
  openPane(st, chat);
  openPane(st, pane("file", "fil_agent123456"), { agent: true, from: "room.c:thr_other123456" });
  assert.equal(besideChat(st, chat.key)[0]?.byAgent, undefined);
  assert.equal(closeBeside(st, chat.key, "fil_agent123456"), false);
});

test("opening again what the person already had does not make it the agent\x27s", () => {
  const st = stage();
  const chat = pane("chat", "thr_one123456", "Ledger");
  openPane(st, chat);
  openPane(st, pane("file", "fil_mine123456"));
  openPane(st, pane("file", "fil_mine123456"), { agent: true, from: chat.key });
  assert.equal(closeBeside(st, chat.key, "fil_mine123456"), false);
});

test("what an agent opens comes to the front, unless the person is writing", () => {
  const st = stage();
  openPane(st, pane("chat", "thr_one123456", "Ledger"));
  openPane(st, pane("file", "fil_first123456"), { agent: true });
  assert.equal(openPane(st, pane("file", "fil_next123456"), { agent: true }), 1);
  assert.equal(st.panes[1]?.target.id, "fil_next123456");
  assert.equal(openPane(st, pane("file", "fil_later123456"), { agent: true, typing: true }), -1);
  assert.equal(st.panes[1]?.target.id, "fil_next123456");
  assert.equal(st.tabs.find((p) => p.target.id === "fil_later123456")?.fresh, true);
});

test("a project an agent opens stands beside the chat, which stays", () => {
  const projects = [{ id: "g_1", projectId: "prj_harbor123456", title: "Harbor" }] as never;
  const st = stage();
  openPane(st, pane("chat", "thr_one123456", "Ledger"));
  const beside = paneFor({ kind: "project", id: "prj_harbor123456", beside: true } as never, projects)!;
  assert.equal(openPane(st, beside, { agent: true }), 1);
  assert.equal(st.panes[0]?.key, "room.c:thr_one123456");
  assert.equal(st.panes[1]?.key, "room.b:g_1");
});
