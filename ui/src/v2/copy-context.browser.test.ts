// "Copy context" as a person meets it: a row in the panel of the chat's three dots, or in the phone's Chat options, puts the page on the clipboard, a note says so, and the page can be read. Computer and phone.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";
import type { Opened } from "./harness/browser.ts";

test.after(closeBrowser);

/** On a computer it is a row in the panel the three dots open; on a phone a row in Chat options. */
const press = async (s: Opened, mod: string): Promise<void> => {
  if (mod === "room") {
    await s.click('.rm-head [data-act="cmopen"]');
    return void (await s.click('.rm-chat [data-act="copyctx"]'));
  }
  await s.click('[data-a=chatmenu]');
  await s.click('[data-a="copyctx"]');
};
/** A clipboard that keeps what it was given, or refuses. */
const clipboard = (works: boolean): void => {
  const w = window as unknown as { __copied?: string };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      write: async (items: { getType(t: string): Promise<Blob> }[]) => {
        if (!works) throw new Error("blocked");
        w.__copied = await (await items[0]!.getType("text/plain")).text();
      },
      writeText: async (t: string) => { if (!works) throw new Error("blocked"); w.__copied = t; },
    },
  });
};
const copied = (): string => (window as unknown as { __copied?: string }).__copied ?? "";

for (const [mod, o] of [["room", {}], ["phone", { view: "thread", id: "calls:v3", size: { width: 420, height: 860 } }]] as const) {
  test(`${mod}: one press copies the page, the note says so and shows it`, async () => {
    const s = await openSurface(mod, o);
    await s.page.evaluate(clipboard, true);
    await press(s, mod);
    await s.waitFor(".v-cpop");
    assert.match(await s.page.evaluate(copied), /A chat, from Vyre/);
    assert.match(await s.text(".v-cpop"), /Copied\. Paste it into any AI app\./);
    await s.click(".v-cpop button");
    assert.match(await s.text(".v-cpop pre"), /A chat, from Vyre/);
    const box = await s.page.evaluate(() => { const b = document.querySelector(".v-cpop")!.getBoundingClientRect(); return { l: b.left, r: b.right, w: innerWidth }; });
    assert.ok(box.l >= 0 && box.r <= box.w, "the note stays on the screen");
    await s.press(".v-cpop pre", "Escape");
    assert.equal(await s.count(".v-cpop"), 0);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

  test(`${mod}: a browser that blocks the copy says so and offers the page`, async () => {
    const s = await openSurface(mod, o);
    await s.page.evaluate(clipboard, false);
    await press(s, mod);
    await s.waitFor(".v-cpop");
    assert.match(await s.text(".v-cpop"), /blocked the copy/);
    await s.click(".v-cpop button");
    assert.match(await s.text(".v-cpop pre"), /A chat, from Vyre/);
    await s.close();
  });

  test(`${mod}: a chat with nothing saved says so, and nothing is copied`, async () => {
    const s = await openSurface(mod, o);
    await s.page.evaluate(clipboard, true);
    await s.page.evaluate(() => {
      const data = (window as unknown as { __v2: { provider: { get(n: string, i?: unknown): Promise<unknown> } } }).__v2.provider;
      const get = data.get.bind(data);
      data.get = (n, i) => (n.endsWith(".brief") ? Promise.resolve(n.startsWith("phone") ? { text: "# A chat, from Vyre\n\nBuilt by code." } : "# A chat, from Vyre\n\nBuilt by code.") : get(n, i));
    });
    await press(s, mod);
    await s.waitFor(".v-cpop");
    assert.equal(await s.text(".v-cpop"), "Nothing to copy yet.");
    assert.equal(await s.page.evaluate(copied), "");
    await s.close();
  });
}
