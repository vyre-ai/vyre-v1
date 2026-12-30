// Chrome on a phone chat: a button only while one of the chat's agents uses it, and otherwise a line behind the chat's name.
import test from "node:test";
import assert from "node:assert/strict";
import { phoneChrome } from "./chrome.ts";
import { viewThread } from "./threads.ts";
import { viewChatMenu, type MenuUi } from "./chatmenu.ts";
import type { Thread } from "./types.ts";

const chat: Thread = { project: { id: "prj_1", n: "Site" }, thread: { id: "t1", n: "Fix", who: [] } as unknown as Thread["thread"], messages: [] };

test("the button shows while an agent of the chat uses Chrome, and goes when it stops", async () => {
  let say: (rows: unknown) => void = () => {};
  const data = {
    get: async () => ["agt_a"],
    watch: (_n: string, _i: unknown, cb: (rows: unknown) => void) => ((say = cb), () => {}),
  };
  const chrome = phoneChrome(() => ({ data, now: () => 0, later: () => () => {} }) as never, () => {});
  const shown = async (): Promise<string> => {
    const first = chrome.inUse(chat, "me");
    await new Promise((r) => setImmediate(r));
    return chrome.inUse(chat, "me") || first;
  };
  assert.equal(await shown(), "");
  say([{ agentId: "agt_a", busy: true, working: true }]);
  assert.equal(await shown(), "prj_1");
  say([{ agentId: "agt_other", busy: true, working: true }]);
  assert.equal(await shown(), "");
  chrome.stop();
  assert.doesNotMatch(viewThread(chat, {}, ""), /data-a="chromeopen"/);
  assert.match(viewThread(chat, {}, "", undefined, false, null, undefined, "prj_1"), /data-a="chromeopen" data-id="prj_1"/);
});

test("behind the chat's name there is the line, with the button or without it", () => {
  const facts = { threadId: "t1", name: "Fix", people: [], others: [] } as unknown as NonNullable<MenuUi["facts"]>;
  const menu = (more: Partial<MenuUi>): string => viewChatMenu({ at: "a", facts, step: "", text: "", err: "", busy: false, ...more }, "a");
  for (const title of [false, true]) assert.match(menu({ title, chrome: "prj_1" }), /data-a="chromeopen" data-id="prj_1"[^]*Chrome and terminal/);
  assert.doesNotMatch(menu({}), /chromeopen/);
});
