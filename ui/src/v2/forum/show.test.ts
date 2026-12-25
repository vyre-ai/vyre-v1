// Show to everyone, in a real browser on the sample: the press under a post an agent wrote only for you.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/render.ts
// @reads /ui/src/v2/forum/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const placed = (where: string) => `article.f-pt:has(.f-where:text-is("${where}"))`;

test("one press shows an agent's post for you to everyone, and your own notes have no such button", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z", size: { width: 1440, height: 900 } });
  await s.waitFor(placed("Only you"));
  assert.equal(await s.count('[data-a="show"]'), 0);
  // the sample's Only-you post, now written by an agent
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider;
    const by = (f) => ({ ...f, posts: f.posts.map((x) => (x.body.startsWith("Raise the price") ? { ...x, by: { kind: "agent", id: "mira" }, more: "The longer part", ...(x.place === "me" ? { mayShow: true } : {}) } : x)) });
    const get = p.get.bind(p), watch = p.watch.bind(p);
    p.get = async (q, i) => { const a = await get(q, i); return a && a.posts ? by(a) : a; };
    p.watch = (q, i, on) => watch(q, i, (a, ...more) => on(a && a.posts ? by(a) : a, ...more));
  })()`);
  await s.fill('input[type="search"]', "price");
  await s.advance(400);
  // the longer part first: nobody shows words they did not see
  await s.waitFor(`${placed("Only you")} [data-a="long"]`);
  assert.equal(await s.count('[data-a="show"]'), 0);
  await s.click('[data-a="long"]');
  await s.waitFor(`${placed("Only you")} [data-a="show"]`);
  assert.equal(await s.text('[data-a="show"]'), "Show to everyone");
  await s.click('[data-a="show"]');
  await s.waitFor(placed("Everyone"));
  assert.equal(await s.count('[data-a="show"]'), 0);
  const sent = (await s.calls()).filter((c) => c.kind === "act" && c.name === "forum.show");
  assert.equal(sent.length, 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
