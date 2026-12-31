// The Tasks page as a person uses it, in a real browser on its sample.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Row } from "./queries.ts";

test.after(closeBrowser);
const open = async (o: Parameters<typeof openSurface>[1] = {}) => {
  const s = await openSurface("tasks", o);
  await s.waitFor(o.data === "nomaps" ? "[data-act=again]" : ".tk-row");
  return s;
};

test("yours come first, then what you gave to others, with who has it and when it is due", async () => {
  const s = await open();
  const text = await s.text();
  assert.ok(text.indexOf("Yours") < text.indexOf("Send the yearly price") && text.indexOf("Book the room") < text.indexOf("Given to others"), text);
  assert.match(text, /From Mira, Not started/);
  assert.match(text, /With Scout, Being checked/);
  assert.match(text, /Due tomorrow/);
  assert.equal(await s.count("button.tk-tick"), 3, "a question and the work of others have nothing to tick");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a tick finishes your work, says so, and Undo brings it back", async () => {
  const s = await open();
  await s.click("button.tk-tick[data-id=tsk_4]");
  await s.waitFor(".tk-note");
  assert.match(await s.text(".tk-note"), /Finished: Book the room/);
  assert.equal(await s.count(".tk-row[data-key=tsk_4]"), 0);
  await s.click("[data-act=undo]");
  await s.waitFor(".tk-row[data-key=tsk_4]");
  assert.equal(await s.count(".tk-note"), 0);
  assert.deepEqual((await s.calls()).filter((c) => c.kind === "act").map((c) => c.name), ["tasks.finish", "tasks.reopen"]);
  await s.close();
});

test("a press opens the chat of the task; one that no chat holds shows its own words here", async () => {
  const s = await open();
  await s.click(".tk-main[data-id=tsk_5]");
  await s.page.waitForFunction(() => document.querySelector(".tk-row") !== null);
  assert.deepEqual((await s.events()).flatMap((e) => (e.open ? [[e.open.kind, e.open.id]] : [])), [["chat", "thr_1"]]);
  await s.click(".tk-main[data-id=tsk_4]");
  await s.waitFor(".tk-more");
  assert.match(await s.text(".tk-more"), /For eight people/);
  await s.click(".tk-main[data-id=tsk_4]");
  assert.equal(await s.count(".tk-more"), 0);
  await s.close();
});

test("finished ones show when asked for, and have nothing to tick", async () => {
  const s = await open();
  await s.click("[data-act=done]");
  await s.waitFor(".tk-row[data-key=tsk_7]");
  assert.match(await s.text(), /Order new chairs[\s\S]*Call the old supplier[\s\S]*Canceled[\s\S]*List last year/);
  assert.equal(await s.count("button.tk-tick"), 0);
  assert.equal(await s.count(".tk-row[data-key=tsk_1]"), 0);
  await s.close();
});

test("when nothing can be read the page says so and offers to try again", async () => {
  const s = await open({ data: "nomaps" });
  assert.match(await s.text(), /could not be read[\s\S]*Try again/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

/** The page reads these rows from now on; "Show finished" makes it read. */
const readsNow = async (s: Awaited<ReturnType<typeof open>>, mine: Partial<Row>[], given: Partial<Row>[]): Promise<void> => {
  const full = (rows: Partial<Row>[], who: string): Row[] => rows.map((r, i) => ({ id: `${who}_${i}`, kind: "work", title: "", state: "todo", blocked: false, who, by: "usr_you", createdAt: i, updatedAt: i, yourTurn: false, ...r }));
  await s.page.evaluate(
    ([a, b]) => {
      const p = (window as unknown as { __v2: { provider: { get: unknown; watch: unknown } } }).__v2.provider;
      const real = p.get as (n: string, i?: unknown) => Promise<unknown>;
      p.watch = () => () => {};
      p.get = (n: string, i?: unknown) => (n === "tasks.mine" ? Promise.resolve(a) : n === "tasks.given" ? Promise.resolve(b) : real.call(p, n, i));
    },
    [full(mine, "usr_you"), full(given, "agt_mira")] as const,
  );
  await s.click("[data-act=done]");
};

test("words in a task are shown as words, never as markup", async () => {
  const s = await open();
  const bad = '"><img src=x onerror=window.__pwned=1>';
  await readsNow(s, [{ id: bad, title: `Mine ${bad}` }], [{ title: `Theirs ${bad}` }]);
  await s.waitFor(".tk-row[data-key^='agt_mira']");
  const text = await s.text();
  assert.ok(text.includes(`Mine ${bad}`) && text.includes(`Theirs ${bad}`), text);
  assert.equal(await s.count("img"), 0);
  assert.equal(await s.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned), undefined);
  await s.close();
});

test("300 tasks: a hundred at a time, a field finds one, and the keyboard opens it", async () => {
  const s = await open();
  await readsNow(s, Array.from({ length: 300 }, (_, i) => ({ title: `Call client ${i + 1}.` })), []);
  await s.waitFor("[data-act=more]");
  assert.equal(await s.count(".tk-row"), 100);
  await s.press("[data-act=more]", "Enter");
  assert.equal(await s.count(".tk-row"), 200);
  await s.fill(".tk-find", "client 217.");
  assert.equal(await s.count(".tk-row"), 1);
  await s.press(".tk-find", "Tab");
  assert.equal(await s.page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Finish Call client 217.");
  await s.page.keyboard.press("Tab");
  await s.page.keyboard.press("Enter");
  await s.page.waitForFunction(() => (window as unknown as { __v2: { events: unknown[] } }).__v2.events.length > 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a searched task that is not yours or given by you is shown by itself, not an empty page", async () => {
  const s = await open({ id: "tsk_other" });
  await s.waitFor("[data-key=named]");
  assert.match(await s.text("[data-key=named]"), /Order the new signs[\s\S]*Two for the front door/);
  assert.equal(await s.count(".tk-row[data-key=tsk_4]"), 1, "your own list is still there");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
