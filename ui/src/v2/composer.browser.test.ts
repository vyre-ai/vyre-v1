// The message box has an edge in dark mode too: a shadow of "none" inside a list of shadows drops the whole list.
// @reads /ui/src/v2/composer.css
// @reads /ui/src/v2/tokens.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";

test.after(closeBrowser);

for (const theme of ["light", "dark"] as const)
  test(`the message box has an edge in ${theme}, at rest and in use`, async () => {
    const s = await openSurface("room", { id: "web", theme });
    await s.waitFor(".v-box");
    const ring = () => s.page.evaluate(() => getComputedStyle(document.querySelector(".v-box")!).boxShadow);
    assert.notEqual(await ring(), "none");
    await s.page.click(".v-box .field");
    assert.notEqual(await ring(), "none");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

test("with agents at work the box is plain, and while you write its edge is the colour of who answers", async () => {
  const s = await openSurface("room", { view: "room", id: "c:list", size: { width: 1440, height: 900 } });
  await s.waitFor(".v-box .field");
  const look = () => s.page.evaluate(() => {
    const box = document.querySelector<HTMLElement>(".v-box")!;
    const probe = box.appendChild(document.createElement("i"));
    probe.style.color = "var(--c, black)";
    const got = { edge: getComputedStyle(box).borderTopColor, theirs: getComputedStyle(probe).color, turning: box.getAnimations({ subtree: true }).filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity).length };
    probe.remove();
    return got;
  });
  const settled = () => s.page.waitForFunction(() => document.querySelector(".v-box")!.getAnimations().length === 0);
  await s.page.evaluate(() => (document.activeElement as HTMLElement).blur()); // the cursor stands in the box when the chat opens
  await settled();
  const rest = await look();
  assert.equal(rest.turning, 0, "nothing goes round the box");
  assert.notEqual(rest.edge, rest.theirs);
  assert.notEqual(rest.theirs, "rgb(0, 0, 0)", "the box knows the colour of who answers");
  await s.page.click(".v-box .field");
  await settled();
  assert.equal((await look()).edge, rest.edge, "an empty box stays plain, also with the cursor in it");
  await s.page.fill(".v-box .field", "Hello");
  await settled();
  assert.equal((await look()).edge, rest.theirs);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
