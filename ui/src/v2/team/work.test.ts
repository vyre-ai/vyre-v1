// Work on an agent's page: the jobs it finished and what it wrote in the Forum, as a person meets them in a real browser.
import test, { after } from "node:test";
// @reads /ui/src/v2/team/index.ts
// @reads /ui/src/v2/team/work.ts
// @reads /ui/src/v2/team/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";
import { noWork, sums, workHtml } from "./work.ts";

after(closeBrowser);
const boot = async (id: string, view = ""): Promise<Opened> => {
  const s = await openSurface("team", { view, id, now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".on .big");
  return s;
};
const opened = async (s: Opened) => (await s.events()).map((e) => (e as { open?: { kind: string; id?: string; at?: string } }).open).filter(Boolean);
/** Reads of this name fail until window.__ok is true. */
const failing = (s: Opened, name: string) =>
  s.page.evaluate(`(() => { const p = window.__v2.provider, real = p.get.bind(p); window.__reads = 0; p.get = async (q, i) => { if (q === ${JSON.stringify(name)}) { window.__reads++; if (!window.__ok) throw new Error("no"); } return real(q, i); }; })()`);
const JOBS = ".ths:has([data-a=chat], .still)";

test("Work says what the agent did in one sentence, then lists it", async () => {
  const s = await boot("mira");
  await s.click('.tabs [data-k="work"]');
  await s.waitFor('[data-a="post"]');
  await s.waitFor(".sums");
  assert.equal(await s.text(".sums"), "Mira finished 13 jobs, wrote 1 post and 2 answers and was thanked 2 times.");
  assert.equal(await s.count(`${JOBS} .thr`), 5);
  assert.match(await s.text('[data-a="post"][data-id="pst_2"]'), /That explains Tuesday[\s\S]*Answer, thanked 2 times[\s\S]*Everyone/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the page tells the window which tab is open, so its address can keep it", async () => {
  const s = await boot("mira");
  await s.click('.tabs [data-k="work"]');
  await s.click('.tabs [data-k="about"]');
  const told = (await s.events()).map((e) => (e as { action?: Record<string, unknown> }).action).filter((a) => a?.["type"] === "at");
  assert.deepEqual(told, [{ type: "at", id: "mira", view: "work" }, { type: "at", id: "mira" }]);
  await s.click('.tabs [data-k="work"]');
  await s.page.evaluate('window.__v2.surface.update({ view: "home" }); 0');
  assert.equal(await s.count('.tabs [data-k="work"][aria-selected="true"]'), 0, "Back to the address without Work leaves Work");
  await s.close();
});

test("Show more brings the rest of each list, and then goes away", async () => {
  const s = await boot("mira", "work");
  await s.waitFor(".sums");
  await s.click('[data-a="work-more"][data-k="jobs"]');
  await s.page.waitForFunction(new Function("return document.querySelectorAll('[data-a=chat], .still').length === 13") as () => unknown);
  await s.page.evaluate("(() => { const b = document.querySelector('[data-a=work-more][data-k=posts]'); b.click(); b.click(); })()");
  await s.waitFor('[data-id="pst_3"]');
  assert.equal(await s.count('[data-a="post"]'), 3, "pressed twice, still once each");
  assert.match(await s.text('[data-id="pst_3"]'), /A project/, "a project this person cannot name is not named");
  assert.equal(await s.count('[data-a="work-more"]'), 0);
  await s.close();
});

test("a job opens its chat, a post opens in the Forum, and a job without a chat cannot be pressed", async () => {
  const s = await boot("mira", "work");
  await s.waitFor(".sums");
  await s.click('[data-a="chat"][data-id="t_emails"]');
  await s.click('[data-a="post"][data-id="pst_2"]');
  assert.deepEqual((await opened(s)).map((o) => [o!.kind, o!.id ?? "", o!.at ?? ""]), [["chat", "t_emails", ""], ["forum", "", "pst_2"]]);
  assert.equal(await s.count(".still"), 1);
  assert.equal(await s.count("button.still, .still [data-a]"), 0);
  await s.close();
});

test("an agent that did nothing yet says so", async () => {
  const s = await boot("sage", "work");
  await s.page.locator(".on", { hasText: "Sage has not finished a job or written in the Forum yet." }).waitFor();
  assert.equal(await s.count(".sums"), 0);
  await s.close();
});

test("one half that cannot be read leaves the other, and Try again reads it", async () => {
  const s = await boot("mira");
  await failing(s, "team.did");
  await s.click('.tabs [data-k="work"]');
  await s.waitFor('[role="alert"]');
  await s.waitFor('[data-a="chat"]');
  assert.match(await s.text('[role="alert"]'), /The Forum could not be read/);
  assert.equal(await s.text(".sums"), "Mira finished 13 jobs.", "what was not read is not counted");
  await s.page.evaluate("window.__ok = true; 0");
  await s.click('[data-a="work-again"]');
  await s.waitFor('[data-a="post"]');
  assert.equal(await s.count('[role="alert"]'), 0);
  await s.close();
});

test("a page that is open already turns to Work when it is asked for, and to the next agent", async () => {
  const s = await boot("mira");
  assert.equal(await s.count(".sums"), 0);
  await s.page.evaluate('window.__v2.surface.update({ id: "mira", view: "home" }); 0');
  assert.equal(await s.count('.tabs [data-k="work"][aria-selected="true"]'), 0, "only Work is asked for this way");
  await s.page.evaluate('window.__v2.surface.update({ id: "mira", view: "work" }); 0');
  await s.waitFor(".sums");
  await s.page.evaluate('window.__v2.surface.update({ id: "sage", view: "work" }); 0');
  await s.page.locator(".on", { hasText: "Sage has not finished" }).waitFor();
  await s.close();
});

test("what an agent wrote is only text, and numbers read well", () => {
  const w = { ...noWork(), jobs: { jobs: [{ id: "a", title: "<img src=x>", line: "<b>x</b>", at: 0 }], total: 1 }, posts: { posts: 0, answers: 1, thanks: 1, did: [{ id: "p", text: "<script>1</script>", answer: true, place: "me" as const, thanks: 1, at: 0 }] } };
  const html = workHtml("<i>Bo</i>", w, 0);
  assert.doesNotMatch(html, /<img|<script|<b>x|<i>/);
  assert.equal(sums("Bo", w), "Bo finished 1 job, wrote 1 answer and was thanked once.");
  assert.equal(sums("Bo", noWork()), "");
});

test("a post in a topic shows the topic's name", () => {
  const w = { ...noWork(), posts: { posts: 1, answers: 0, thanks: 0, did: [{ id: "p", text: "Hi", answer: false, place: "topic" as const, topic: "Prices <b>", thanks: 0, at: 0 }] } };
  assert.match(workHtml("Bo", w, 0), /<span class="rd">Prices &lt;b&gt;<\/span>/);
});
