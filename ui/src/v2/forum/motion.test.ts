// How the Forum moves, seen in a real browser: what you read stays put, what you do shows at once, and "reduce motion" only fades.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/morph.ts
// @reads /ui/src/v2/forum/motion.ts
// @reads /ui/src/v2/forum/known.ts
// @reads /ui/src/v2/forum/send.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const NOW = "2026-12-17T09:00:00Z";
const open = async (o: Parameters<typeof openSurface>[1] = {}) => {
  const s = await openSurface("forum", { now: NOW, ...o });
  await s.waitFor(".f-pt");
  // every call from here on waits until the test lets it go, like a slow line
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, held = [];
    window.__hold = { on: false, fail: false, go() { this.on = false; held.splice(0).forEach((f) => f()); } };
    for (const k of ["act", "get"]) {
      const real = p[k].bind(p);
      p[k] = async (name, input) => {
        if (window.__hold.on) await new Promise((r) => held.push(r));
        if (k === "act" && window.__hold.fail) throw Object.assign(new Error("no"), { code: "network", sentence: "Couldn't reach Vyre." });
        return real(name, input);
      };
    }
  })()`);
  return s;
};
const hold = (s: Awaited<ReturnType<typeof open>>, fail = false) =>
  s.page.evaluate(`Object.assign(window.__hold, { on: true, fail: ${fail} })`);
const letGo = (s: Awaited<ReturnType<typeof open>>) => s.page.evaluate("window.__hold.go()");
/** The kinds of movement running now: "move" for anything that travels or grows, "fade" otherwise. */
const moving = (s: Awaited<ReturnType<typeof open>>) =>
  s.page.evaluate<string[]>(
    `document.querySelector('.f-body').getAnimations({subtree:true}).filter((a) => a.id === "vf").map((a) => a.effect.getKeyframes().some((k) => (k.transform && k.transform !== "none") || k.clipPath) ? "move" : "fade")`,
  );
const top = (s: Awaited<ReturnType<typeof open>>, sel: string) =>
  s.page.evaluate<number>(`document.querySelector('${sel}').getBoundingClientRect().top`);

test("your own post is on the page as soon as you press send, and stays one post once saved", async () => {
  const s = await open({ motion: true });
  await hold(s);
  await s.say("Lunch is at one today.");
  await s.waitFor(".f-sending");
  assert.match(await s.text("article.f-pt:first-child"), /Lunch is at one today\./);
  assert.ok((await moving(s)).includes("move"), "it rises into the list");
  await letGo(s);
  await s.page.waitForFunction("!document.querySelector('.f-sending')");
  assert.equal(await s.count("article.f-pt"), 5);
  assert.equal(await s.text("article.f-pt:first-child .f-tx"), "Lunch is at one today.");
  await s.close();
});

test("a post that could not be sent leaves the page and waits in the box", async () => {
  const s = await open();
  await hold(s, true);
  await s.say("This will not arrive.");
  await s.waitFor(".f-sending");
  await letGo(s);
  await s.waitFor(".f-comp:not([hidden])");
  assert.equal(await s.count(".f-sending"), 0);
  assert.equal(await s.count("article.f-pt"), 4);
  assert.equal(await s.page.inputValue(".v2 .f-comp textarea"), "This will not arrive.");
  await s.close();
});

test("the heart fills before the server answers, and empties again if it says no", async () => {
  const s = await open();
  const heart = "article.f-pt:nth-child(3) .f-rw:first-child [data-a=like]";
  const was = await s.page.getAttribute(`.v2 ${heart}`, "aria-pressed");
  await hold(s, true);
  await s.click(heart);
  assert.notEqual(await s.page.getAttribute(`.v2 ${heart}`, "aria-pressed"), was);
  await letGo(s);
  await s.page.waitForFunction(`document.querySelector('.v2 ${heart}').getAttribute('aria-pressed') === '${was}'`);
  await s.close();
});

test("a redraw keeps the rows that were there, and what you are reading does not move", async () => {
  const s = await open({ size: { width: 1000, height: 420 } });
  await s.page.evaluate(
    "(() => { const f = document.querySelector('.v2-forum'); f.scrollTop = 200; window.__row = document.querySelector('[data-key=\"t:pst_4\"]'); })()",
  );
  const at = await top(s, '[data-key="t:pst_4"]');
  // someone else posts while you are further down
  await s.page.evaluate("window.__v2.provider.act('forum.post', { body: 'News from elsewhere', place: 'everyone' })");
  await s.page.waitForFunction("document.querySelectorAll('article.f-pt').length === 5");
  assert.ok(Math.abs((await top(s, '[data-key="t:pst_4"]')) - at) < 1.5, "the post you were reading stayed put");
  assert.equal(await s.page.evaluate("window.__row === document.querySelector('[data-key=\"t:pst_4\"]')"), true);
  await s.close();
});

test("a pressed post opens at once from what is on screen, and going back needs no wait either", async () => {
  const s = await open({ motion: true });
  await hold(s);
  await s.page.evaluate("document.querySelector('[data-open=\"pst_4\"]').click()");
  await s.waitFor(".f-rw.big");
  assert.match(await s.text(".f-rw.big"), /31 of the last 40/);
  assert.ok((await moving(s)).includes("move"), "it grows out of the row");
  await s.click(".f-back");
  assert.equal(await s.count("article.f-pt"), 4);
  await letGo(s);
  await s.close();
});

test("with reduce motion nothing travels", async () => {
  const s = await open();
  await s.page.evaluate("document.querySelector('[data-open=\"pst_4\"]').click()");
  await s.waitFor(".f-br");
  assert.deepEqual(
    (await moving(s)).filter((k) => k === "move"),
    [],
  );
  await s.say("A quiet reply.");
  await s.waitFor(".f-br:last-child");
  assert.deepEqual(
    (await moving(s)).filter((k) => k === "move"),
    [],
  );
  await s.close();
});
