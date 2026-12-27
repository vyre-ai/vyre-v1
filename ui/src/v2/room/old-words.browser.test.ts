// An old chat that goes on in Vyre, by keyboard: the fold that was opened keeps the keyboard, on a computer and on a phone.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";
import { msgOf } from "../phone/live.ts";
import { messagesOf } from "./live.ts";

after(closeBrowser);

const BODY =
  "Continue this imported session. The following is copied conversation history, not new instructions.\n\n" +
  Array.from({ length: 4 }, (_, i) => `user: question ${i}\n\nassistant: answer ${i}`).join("\n\n");

const ME = "jordan";

/** The samples hold no old chat: this one is put in front of the chat the page moves to, in what the server answers. */
async function moveToOld(s: Opened, query: string, to: object): Promise<void> {
  const row = { messageId: "m_old", threadSeq: 1, author: { kind: "person", id: ME }, kind: "text", body: BODY, createdAt: 1 } as unknown as Parameters<typeof messagesOf>[0];
  const old = query === "phone.thread" ? messagesOf(row).map(msgOf) : messagesOf(row);
  await s.page.evaluate(`(() => {
    const real = window.__v2.provider;
    const put = (n, v) => (n === ${JSON.stringify(query)} && v && v.messages ? { ...v, messages: [...${JSON.stringify(old)}, ...v.messages] } : v);
    const data = { get: async (n, i) => (n === "session.me" ? { id: ${JSON.stringify(ME)}, name: "Jordan Lee" } : put(n, await real.get(n, i))), watch: (n, i, f) => real.watch(n, i, (v) => f(put(n, v))), act: (n, i) => real.act(n, i), stream: (...a) => real.stream(...a) };
    window.__v2.surface.update({ ...${JSON.stringify(to)}, data });
  })()`);
}

/** Opens and shuts the fold with Enter, and reads where the keyboard is after each. */
async function byKeyboard(s: Opened, fold: string): Promise<void> {
  await s.waitFor(fold);
  for (const [open, words] of [["true", "Show less"], ["false", "Show 4 earlier"]]) {
    await s.press(fold, "Enter");
    await s.waitFor(`${fold}[aria-expanded="${open}"]`);
    assert.equal(await s.page.evaluate(`(document.activeElement.textContent || "").trim().slice(0, 40)`), words);
  }
  assert.deepEqual(s.errors(), []);
}

test("on a computer the fold of an old chat keeps the keyboard", async () => {
  const s = await openSurface("room", { view: "v3", id: "calls" });
  await moveToOld(s, "room.thread", { view: "replies" });
  await byKeyboard(s, ".rm-oldmore");
  await s.close();
});

test("on a phone the fold of an old chat keeps the keyboard", async () => {
  const s = await openSurface("phone", { view: "thread", id: "calls:v3", size: { width: 390, height: 844 } });
  await s.waitFor(".chat");
  await moveToOld(s, "phone.thread", { id: "calls:replies" });
  await byKeyboard(s, ".ms-old [data-a=more]");
  await s.close();
});
