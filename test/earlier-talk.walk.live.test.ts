// The grey line "Before: ..." in the list of chats: pressing it opens the assistant's chat where the earlier talk began, also when that is far above what a chat loads first, and also when that chat is open already.
// Real server, real browser, a stand-in for the AI; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel } from "./support/live.ts";

const FIRST = "Compare three printers for the harbor office and tell me which is cheapest to run";
const SECOND = "New topic: write a dinner invitation for the whole harbor crew next Friday evening";
/** a chat loads its last 80 messages: with an answer to each, the first words are well above that */
const MORE = 45;

const model = () =>
  scriptedModel(async function* (input) {
    yield { type: "text", text: `Read: ${(input.trigger?.body ?? "nothing").slice(0, 40)}` };
  });

interface Recent {
  threadId: string;
  title?: string;
  before?: { title: string; messageId: string };
}

const screens = {
  computer: { size: { width: 1440, height: 900 }, row: ".msg[data-mk]", menu: ".sg-space", chats: '.x7-navm [data-k="chats"]' },
  phone: { size: { width: 390, height: 844 }, row: ".ms", menu: '[data-a="space"]', chats: '[data-a="nav-go"][data-to="chats"]' },
};

for (const [name, s] of Object.entries(screens)) {
  test(`${name}: "Before" in the list of chats opens the earlier talk at its first words`, { timeout: 280_000 }, async (t) => {
    await newOwner(t, { size: s.size, model: model() }, async ({ page, origin, ask, shot }) => {
      const until = async <T>(what: string, look: () => Promise<T | undefined | false>): Promise<T> => {
        for (let i = 0; i < 300; i++) {
          const got = await look();
          if (got) return got;
          await page.waitForTimeout(100);
        }
        throw new Error(`waited 30 s for: ${what}`);
      };
      const recent = async (id: string): Promise<Recent | undefined> => {
        const l = await ask<Record<string, Recent[]>>("chat.recent", {});
        return [...(l["today"] ?? []), ...(l["yesterday"] ?? []), ...(l["earlier"] ?? [])].find((r) => r.threadId === id);
      };
      const answered = (id: string, words: string) =>
        until(`an answer to "${words}"`, async () => {
          const { messages } = await ask<{ messages: { body?: string }[] }>("chat.messages.list", { threadId: id, limit: 6 });
          return messages.at(-1)?.body === `Read: ${words.slice(0, 40)}`;
        });

      const first = await ask<{ threadId: string; message: { messageId: string } }>("chat.to_assistant", { body: FIRST, idempotencyKey: "first" });
      const id = first.threadId;
      await answered(id, FIRST);
      const title = (await until("the first talk to get its name", async () => {
        const r = await recent(id);
        return r?.title && r.title !== "New chat" ? r : undefined;
      })).title!;
      for (let i = 1; i <= MORE; i++) {
        const words = `Harbor note number ${i}`;
        await ask("chat.post", { threadId: id, body: words, idempotencyKey: `more${i}` });
        await answered(id, words);
      }
      const second = await ask<{ threadId: string }>("chat.to_assistant", { body: SECOND, idempotencyKey: "second" });
      assert.equal(second.threadId, id, "both talks are in the one chat with the assistant");
      await answered(id, SECOND);
      const named = await until("the list to name the earlier talk", async () => (await recent(id))?.before);
      assert.equal(named.messageId, first.message.messageId);
      t.diagnostic(`the earlier talk is called "${named.title}", first seen as "${title}"`);

      const line = page.locator(s.row).filter({ hasText: FIRST }).filter({ visible: true }).first();
      /** on the screen and not covered: what stands at the middle of the message is the message */
      const seen = (): Promise<boolean> =>
        page.evaluate(({ row, words }) => {
          const e = [...document.querySelectorAll<HTMLElement>(row)].find((x) => x.offsetParent && x.innerText.includes(words));
          if (!e) return false;
          const b = e.getBoundingClientRect();
          const at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
          return b.y >= 0 && b.bottom <= innerHeight && at !== null && (e.contains(at) || at.contains(e));
        }, { row: s.row, words: FIRST });
      const press = async (): Promise<void> => {
        await page.locator(s.menu).filter({ visible: true }).first().click();
        await page.locator(s.chats).filter({ visible: true }).first().click();
        const bef = page.locator(".bef").filter({ visible: true }).first();
        await bef.waitFor();
        assert.match(await bef.innerText(), new RegExp(`Before: ${named.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      };
      const opensThere = async (when: string): Promise<void> => {
        await page.locator(".bef").filter({ visible: true }).first().click();
        await until(`the first words of the earlier talk on the screen, ${when}`, seen).catch(async (e: Error) => {
          throw new Error(`${e.message}; they stand at ${JSON.stringify(await line.boundingBox({ timeout: 500 }).catch(() => "nowhere"))}`);
        });
        // it stays there: nothing pulls the chat back to its end afterwards
        await page.waitForTimeout(1500);
        assert.ok(await seen(), `still on the screen a moment later, ${when}`);
      };

      await page.goto(`${origin}/v2`);
      await press();
      await shot(`${name}-before-1-list`);
      await opensThere("from Home");
      await shot(`${name}-before-2-opened`);

      if (name === "phone") await page.goto(`${origin}/v2`);
      else {
        // the same chat is open: go to its end by hand, then press the line again
        await page.locator(s.row).filter({ visible: true }).first().hover();
        await until("the end of the chat", async () => {
          await page.mouse.wheel(0, 20_000);
          return !(await seen()) && (await page.locator(s.row).filter({ hasText: `Read: ${SECOND.slice(0, 40)}` }).filter({ visible: true }).count()) > 0;
        });
      }
      await press();
      await opensThere("pressed a second time");
      await shot(`${name}-before-3-again`);
    });
  });
}
