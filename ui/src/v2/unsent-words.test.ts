// What a person has typed and not sent comes back after a reload, and is forgotten once it is sent or thrown away.
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/files/folder-chats.ts
// @reads /ui/src/v2/team/new.ts
// @reads /ui/src/v2/calendar/calendar.ts
// @reads /ui/src/v2/kept-words.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeKept, openKept, type KeptPage } from "./harness/kept-page.ts";

test.after(closeKept);

const BOX = ".v2 .f-comp textarea";
const value = (k: KeptPage, sel: string): Promise<string> => k.page.locator(sel).inputValue();
const reads = async (k: KeptPage, sel: string, want: string): Promise<void> => {
  await k.page.waitForSelector(sel);
  assert.equal(await value(k, sel), want);
};
const ownBox = async (k: KeptPage): Promise<void> => {
  await k.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await k.page.waitForSelector(BOX);
};

test("an unsent Forum post and reply come back, and a sent one does not", async () => {
  const k = await openKept("forum");
  await k.page.waitForSelector(".v2 .f-pt");
  await ownBox(k);
  await k.page.fill(BOX, "half a post");
  await k.page.click(".v2 .f-pt >> nth=0");
  await k.page.waitForSelector(`${BOX}`);
  await k.page.fill(BOX, "half a reply");
  await k.reload();
  await k.page.waitForSelector(".v2 .f-pt");
  await reads(k, BOX, "half a post");
  await k.page.click(".v2 .f-pt >> nth=0");
  await k.page.waitForFunction("document.querySelector('.v2 .f-comp textarea').value === 'half a reply'");
  // a send that fails keeps the words; one that holds forgets them
  await k.page.evaluate("(() => { const p = window.__v2.provider; const real = p.act.bind(p); p.act = () => { p.act = real; return Promise.reject(new Error('offline')); }; })()");
  await k.page.click(".v2 .f-send");
  await k.reload();
  await k.page.waitForSelector(".v2 .f-pt");
  await k.page.click(".v2 .f-pt >> nth=0");
  await k.page.waitForFunction("document.querySelector('.v2 .f-comp textarea').value === 'half a reply'");
  await ownBox(k);
  await k.page.click(".v2 .f-send");
  await k.page.waitForFunction("window.__v2.provider.calls().some((c) => c.name === 'forum.reply')");
  await k.page.waitForFunction("!localStorage.getItem('vyre.drafts').includes('half a reply')");
  assert.deepEqual(k.errors, []);
  await k.close();
});

test("the starting words of a folder's chat come back, and go once the chat starts", async () => {
  const k = await openKept("files", { view: "" });
  const folder = async (): Promise<void> => {
    await k.page.click('.v2 .fo[data-name="Website"]');
    await k.page.waitForSelector(".v2 .fcdock textarea");
  };
  await folder();
  await k.page.fill(".v2 .fcdock textarea", "look at these pages");
  await k.reload();
  await folder();
  await reads(k, ".v2 .fcdock textarea", "look at these pages");
  await k.page.click('.v2 .fcdock [data-c=send][aria-disabled="false"]');
  await k.page.waitForFunction("window.__v2.events.some((e) => e.open)");
  await k.reload();
  await folder();
  await reads(k, ".v2 .fcdock textarea", "");
  assert.deepEqual(k.errors, []);
  await k.close();
});

test("a half-made new agent comes back where it was, and is forgotten once added", async () => {
  const k = await openKept("team", { view: "", id: "new" });
  await k.page.click('.v2 [data-t="A developer to support the dev team"]');
  await k.page.waitForSelector(".v2 .nm2");
  await k.page.fill(".v2 .nm2", "Quill");
  await k.reload();
  await reads(k, ".v2 .nm2", "Quill");
  await k.page.click('.v2 [data-a="add"]');
  await k.page.waitForFunction("window.__v2.provider.calls().some((c) => c.name === 'team.create')");
  await k.page.waitForFunction("!localStorage.getItem('vyre.drafts').includes('Quill')");
  assert.deepEqual(k.errors, []);
  await k.close();
});

test("a typed event form comes back until it is cancelled or saved", async () => {
  const k = await openKept("calendar");
  const title = ".v2 .cl-pop [name=title]";
  const start = async (words: string): Promise<void> => {
    await k.page.click(".v2 [data-act=new]");
    await k.page.fill(title, words);
  };
  await k.page.waitForSelector(".v2 .cl-hours");
  await start("Lunch with the builders");
  await k.reload();
  await reads(k, title, "Lunch with the builders");
  await k.page.press(title, "Escape");
  await k.reload();
  await k.page.waitForSelector(".v2 .cl-hours");
  assert.equal(await k.page.locator(title).count(), 0);
  await start("Site visit");
  await k.page.press(title, "Enter");
  await k.page.waitForSelector(title, { state: "detached" });
  await k.reload();
  await k.page.waitForSelector(".v2 .cl-hours");
  assert.equal(await k.page.locator(title).count(), 0);
  assert.deepEqual(k.errors, []);
  await k.close();
});
