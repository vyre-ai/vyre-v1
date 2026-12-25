// The first thing a new owner does on the 2.0 page: writes to the assistant from Home, reads the answer, writes back, and finds all of it again after a reload. On a computer and at phone size.
// Real server, real browser, a stand-in for the AI; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel } from "./support/live.ts";

const FIRST = "Plan the harbor repair";
const ASKS = "Which harbor do you mean?";
const REPLY = "The one in Aberdeen";
const ENDS = "Then I start with the north pier.";

/** The assistant answers what it was given: the reply only makes sense to it when the first message came along. */
const model = () =>
  scriptedModel(async function* (input) {
    const asked = input.trigger?.body ?? "nothing";
    const before = input.history.map((m) => m.body);
    const text = asked === FIRST ? ASKS : asked === REPLY && before.includes(FIRST) && before.includes(ASKS) ? ENDS : `I was given "${asked}" after ${JSON.stringify(before)}`;
    yield { type: "text", text };
  });

interface Screen {
  size: { width: number; height: number };
  /** where the first message is typed, and the box in the chat itself */
  home: string;
  chat: string;
  send: string;
  /** one message, the words in it, and the mark of the person's own */
  row: string;
  words: string;
  own: string;
}

const screens: Record<string, Screen> = {
  computer: { size: { width: 1440, height: 900 }, home: "input.x7-field", chat: "#rm-field", send: "[data-act=send]", row: ".msg[data-mk]", words: ".bub, .md", own: ".mine" },
  phone: { size: { width: 390, height: 844 }, home: "input[data-in=draft]", chat: "[data-in=draft]", send: "[data-a=send]", row: ".ms", words: ".ms-t", own: ".me" },
};

for (const [name, s] of Object.entries(screens)) {
  test(`${name}: a new owner writes a first chat, gets an answer, replies, and all of it is there after a reload`, { timeout: 170_000 }, async (t) => {
    await newOwner(t, { size: s.size, model: model() }, async ({ page, origin, ask, shot }) => {
      /** waits until the chat shows exactly these messages, in this order, each once and on the right side */
      const shows = async (want: [who: "me" | "assistant", words: string][]): Promise<void> => {
        const read = (): Promise<string[][]> =>
          page.evaluate(({ row, words, own }) => [...document.querySelectorAll<HTMLElement>(row)].filter((e) => e.offsetParent).map((e) => [e.matches(own) ? "me" : "assistant", e.querySelector<HTMLElement>(words)?.innerText.trim() ?? ""]), s);
        await page
          .waitForFunction(({ row, words, own, want }) => JSON.stringify([...document.querySelectorAll<HTMLElement>(row)].filter((e) => e.offsetParent).map((e) => [e.matches(own) ? "me" : "assistant", e.querySelector<HTMLElement>(words)?.innerText.trim() ?? ""])) === JSON.stringify(want), { ...s, want })
          .catch(async () => assert.deepEqual(await read(), want));
      };

      await page.goto(`${origin}/v2`);
      await page.locator(s.home).fill(FIRST);
      await page.locator(s.send).filter({ visible: true }).first().click();
      await shows([["me", FIRST], ["assistant", ASKS]]);
      await shot(`${name}-1-answered`);

      const box = page.locator(s.chat).filter({ visible: true });
      await box.fill(REPLY);
      await box.press("Enter");
      const all: ["me" | "assistant", string][] = [["me", FIRST], ["assistant", ASKS], ["me", REPLY], ["assistant", ENDS]];
      await shows(all);
      assert.equal(await box.inputValue(), "", "the box is empty again after sending");

      await page.reload();
      await shows(all);
      await shot(`${name}-2-after-reload`);

      // the page may keep a copy of its own: the server holds the same four, in one chat
      const chats = (await ask<{ threads: { threadId: string }[] }>("threads.list_with_state", { state: "all" })).threads;
      const kept = await Promise.all(chats.map(async (c) => (await ask<{ messages: { body?: string }[] }>("chat.messages.list", { threadId: c.threadId })).messages.map((m) => m.body)));
      assert.deepEqual(kept.filter((c) => c.includes(FIRST)), [all.map(([, words]) => words)]);
    });
  });
}
