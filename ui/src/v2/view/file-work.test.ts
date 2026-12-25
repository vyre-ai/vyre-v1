// What the page does after something was asked about a file: the parts that decide, and the whole of it pressed through in a browser.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { answerOf, changedBy, changes, type Work } from "./file-work.ts";

const work: Work = { agentId: "agt_mira", name: "Mira", thread: "th_1", seq: 3, n: 7, before: "One\nTwo", at: 0 };
const v = (n: number, who: string): { n: number; who: string; ago: string; note: string; today: boolean } => ({ n, who, ago: "", note: "", today: true });
const said = (threadSeq: number, body: string, kind = "agent", blocks: { type: string; data?: unknown }[] = []) => ({ threadSeq, body, author: { kind }, blocks });

test("only a version the asked agent saved after the question counts as its change", () => {
  assert.equal(changedBy(work, [v(8, "usr_jordan"), v(7, "agt_mira")]), null);
  assert.equal(changedBy(work, [v(9, "agt_mira"), v(7, "usr_jordan")])?.n, 9);
});

test("the answer is what the agent said after our message, and a failed turn is called failed", () => {
  assert.deepEqual(answerOf({ messages: [said(2, "earlier"), said(4, "a person", "user")] }, 3), {});
  assert.deepEqual(answerOf({ messages: [said(5, " It is shorter now. "), said(4, "first")] }, 3), { answer: "It is shorter now." });
  assert.deepEqual(answerOf({ messages: [said(4, "", "agent", [{ type: "turn_status", data: { state: "failed" } }])] }, 3), { failed: true });
});

test("a change shows the old line struck and the new one marked, and text is never markup", () => {
  const html = changes("# Title\nTwo\nSame", "# Title\n<img src=x>\nSame", "agt_mira");
  assert.match(html, /<h2>Title<\/h2>/);
  assert.match(html, /<del>Two<\/del>/);
  assert.match(html, /<ins>&lt;img src=x&gt;<\/ins>/);
  assert.match(html, /<p>Same<\/p>/);
  assert.equal(html.split('class="atf"').length - 1, 1, "the agent stands at one place, the first change");
});

after(async () => {
  await closeBrowser();
});

type Watcher = (value: unknown) => void;
interface Win {
  __v2: { provider: { act(a: string, i: unknown): Promise<unknown>; get(q: string, i: unknown): Promise<unknown>; watch(q: string, i: unknown, on: Watcher): () => void } };
  __surface: { say(t: string): boolean; update(p: { id: string }): void };
  __on: Record<string, Watcher>;
  __restored: number;
}

/** The sample page with a server that takes the words, and whose versions and answer the test decides. */
async function asked(): Promise<Harness> {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "copy" });
  await h.ready();
  await h.page.evaluate(() => {
    const w = window as unknown as Win;
    const p = w.__v2.provider;
    const act = p.act.bind(p);
    const get = p.get.bind(p);
    w.__on = {};
    w.__restored = 0;
    p.act = (a, i) => {
      if (a === "file.say") return Promise.resolve({ agentId: "agt_mira", name: "Mira", thread: "th_1", seq: 3 });
      if (a === "file.restore") w.__restored++;
      return act(a, i);
    };
    p.get = async (q, i) => {
      const got = (await get(q, i)) as Record<string, unknown> | null;
      return q === "file.get" && got && w.__restored === 0 && w.__on["changed"] ? { ...got, md: "Home page copy\nA much shorter top line.", blocks: undefined } : got;
    };
    p.watch = (q, _i, on) => {
      w.__on[q] = on;
      return () => delete w.__on[q];
    };
    w.__surface.say("make the top line shorter");
  });
  await h.page.waitForSelector('[data-wk="working"]');
  return h;
}
const answer = (h: Harness, value: unknown): Promise<void> => h.page.evaluate((x) => (window as unknown as Win).__on["file.answer"]!(x), value);
const saved = (h: Harness): Promise<void> =>
  h.page.evaluate(() => {
    const w = window as unknown as Win;
    w.__on["changed"] = () => undefined;
    w.__on["file.versions"]!([{ n: 8, who: "agt_mira", ago: "just now", note: "Shortened", today: true, vid: "v8" }, { n: 7, who: "usr_me", ago: "1 h ago", note: "Saved", today: true, vid: "v7" }]);
  });
const line = (h: Harness): Promise<string> => h.page.locator(".wkt").innerText().then((t) => t.replace(/\s+/g, " "));

test("after asking, the agent stays on the page; its change is shown old and new, and Undo brings the old text back", async () => {
  const h = await asked();
  assert.match(await line(h), /Mira is working on this/);
  assert.equal(await h.page.locator('.wk [data-state="working"]').count(), 1);
  await saved(h);
  await h.page.waitForSelector('[data-wk="changed"]');
  assert.match(await line(h), /Mira changed this\.\s+Keep\s+Undo/);
  assert.match(await h.page.locator(".chg del").first().innerText(), /\w/);
  assert.match(await h.page.locator(".chg ins").last().innerText(), /A much shorter top line/);
  assert.equal(await h.page.locator(".chg .at .atf").count(), 1);
  await h.page.locator('[data-a="unwork"]').click();
  await h.page.waitForFunction(() => !document.querySelector(".wk") && !document.querySelector(".chg"));
  assert.equal(await h.page.evaluate(() => (window as unknown as Win).__restored), 1);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("an answer with no change sits beside the text and says nothing changed", async () => {
  const h = await asked();
  await answer(h, { answer: "The top line is already short." });
  assert.match(await line(h), /Mira answered\. Nothing has changed\./);
  assert.equal(await h.page.locator(".ans").innerText(), "The top line is already short.");
  assert.equal(await h.page.locator(".chg").count(), 0);
  await h.page.locator('.wk [data-a="keep"]').click();
  assert.equal(await h.page.locator(".wk").count(), 0);
  await h.close();
});

test("a turn that failed is said so", async () => {
  const h = await asked();
  await answer(h, { failed: true });
  assert.match(await line(h), /Mira could not finish/);
  await h.close();
});

test("leaving the file and coming back finds the agent still at it", async () => {
  const h = await asked();
  await h.page.evaluate(() => (window as unknown as Win).__surface.update({ id: "pricing" }));
  await h.page.waitForFunction(() => document.querySelector(".fn")?.textContent === "pricing.md" && !document.querySelector(".wk"));
  await h.page.evaluate(() => (window as unknown as Win).__surface.update({ id: "copy" }));
  await h.page.waitForSelector('[data-wk="working"]');
  await h.close();
});
