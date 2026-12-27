// The way from a project on the phone to its goal: the name at the top is a button, only when there is a goal to open.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { emptyData, loadScreen } from "./screens.ts";
import { viewThreads } from "./threads.ts";
import type { Threads } from "./types.ts";

after(closeBrowser);

const WAY = /<button[^>]*data-a="goal"[^>]*>/;

/** Open a project; `goal` is what the Space answers for its goal. Gives the page, and how to send a live change. */
async function open(id: string, goal: () => unknown): Promise<{ html: () => string; change: () => void }> {
  const D = emptyData();
  const list = (): Threads => ({ project: { id, n: id }, threads: [] });
  let push: (x: unknown) => void = () => {};
  const get = async (name: string): Promise<unknown> => {
    if (name === "phone.goal") return goal();
    if (name === "phone.projectThreads" || name === "phone.threads") return list();
    if (name === "phone.record") return { name: "New <site>" };
    return null;
  };
  const watch = (name: string, _in: unknown, cb: (x: unknown) => void): (() => void) => {
    if (name === "phone.projectThreads" || name === "phone.threads") push = cb;
    return () => {};
  };
  const ctx = { id, data: { get, watch }, now: () => 0 };
  await loadScreen("threads", { D, u: {}, ctx: () => ctx, tokens: () => [], setOff: () => {}, render: () => {} } as unknown as Parameters<typeof loadScreen>[1]);
  return { html: () => viewThreads(D.threads!, false, () => ""), change: () => push(list()) };
}

test("the name of a project with a goal opens that goal, also after a live change", async () => {
  const p = await open("gol_1", () => ({ projectId: "prj_1" }));
  assert.match(p.html(), WAY);
  assert.match(p.html().match(WAY)![0], /data-id="gol_1"/);
  assert.match(p.html(), /New &lt;site&gt;/);
  p.change();
  assert.match(p.html(), WAY);
});

test("no goal, no button: a project with none, one that could not be read, a plain chat", async () => {
  assert.doesNotMatch((await open("prj_1", () => ({ projectId: "prj_1" }))).html(), WAY);
  assert.doesNotMatch((await open("gol_1", () => null)).html(), WAY);
  assert.doesNotMatch((await open("gol_1", () => { throw new Error("refused"); })).html(), WAY);
  assert.doesNotMatch((await open("c:th_1", () => ({ projectId: "prj_1" }))).html(), WAY);
});

test("pressing the name opens the goal, and it is big enough for a finger", async () => {
  const s = await openSurface("phone", { view: "threads", id: "calls", theme: "light", size: { width: 390, height: 844 } });
  await s.waitFor(".at");
  const way = s.page.locator("button.cap-go");
  assert.equal(await way.innerText(), "Book 10 demo calls");
  const box = (await way.boundingBox())!;
  assert.ok(box.height >= 44, String(box.height));
  assert.ok(await way.locator(".cap-t").evaluate((n) => n.scrollWidth <= n.clientWidth), "a short name is shown whole");
  // the arrow stands beside the name, also when the name is too long for the bar
  for (const long of [false, true]) {
    if (long) await way.locator(".cap-t").evaluate((n) => { n.textContent = "Book 10 demo calls with dental clinics in the north before the end of January"; });
    const name = (await s.page.locator(".cap-go .cap-t").boundingBox())!;
    const arrow = (await s.page.locator(".cap-go .ic").boundingBox())!;
    const cap = (await s.page.locator(".cap-go").boundingBox())!;
    assert.ok(arrow.x >= name.x + name.width, "the arrow is after the name");
    assert.ok(Math.abs(arrow.y + arrow.height / 2 - (name.y + name.height / 2)) < 3, "on the same line");
    assert.ok(arrow.x + arrow.width <= cap.x + cap.width, "inside the bar");
    if (long) await way.locator(".cap-t").evaluate((n) => { n.textContent = "Book 10 demo calls"; });
  }
  await way.click();
  const opened = await s.page.evaluate(() => (globalThis as unknown as { __v2: { events: Array<{ open?: unknown }> } }).__v2.events.flatMap((e) => (e.open ? [e.open] : [])));
  assert.deepEqual(opened.at(-1), { kind: "goal", id: "calls" });
  await s.page.close();
});
