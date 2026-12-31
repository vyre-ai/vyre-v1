// The keyboard and a window in front of everything, in a real browser: it goes in, stays in, survives a redraw, and goes back to what opened the window.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";
import type { Opened } from "./harness/browser.ts";

test.after(closeBrowser);

/** What has the keyboard: its label, or its words. */
const at = (s: Opened): Promise<string> =>
  s.page.evaluate(() => new Promise<string>((done) => setTimeout(() => {
    const e = document.activeElement as HTMLElement;
    done(e === document.body ? "nothing" : e.getAttribute("aria-label") ?? e.textContent ?? "");
  }, 30)));
const key = (s: Opened, k: string): Promise<void> => s.page.press(":focus", k);

/** A page that is drawn afresh on every press, as the 2.0 screens are. */
const page = (): void => {
  const host = document.body.appendChild(document.createElement("div"));
  let open = false, n = 0;
  const draw = (): void => {
    host.innerHTML = '<button data-a="open">Open</button><button data-a="other">Other</button>' +
      (open ? `<div role="dialog" aria-modal="true" aria-label="Account"><button data-a="first">First</button><button data-a="count">Count ${n}</button><button data-a="close">Close</button></div>` : "") +
      '<button data-a="after">After</button>';
  };
  host.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).dataset["a"];
    if (a === "open") open = true;
    if (a === "close") open = false;
    if (a === "count") n++;
    draw();
  });
  draw();
};

test("a window takes the keyboard, keeps it through Tab and a redraw, and gives it back", async () => {
  const s = await openSurface("demo");
  await s.page.evaluate(page);
  await s.page.press('[data-a="open"]', "Enter");
  assert.equal(await at(s), "Account", "the window itself, so its name is read out");
  await key(s, "Tab");
  assert.equal(await at(s), "First");
  await key(s, "Shift+Tab");
  assert.equal(await at(s), "Close", "back from the first comes to the last");
  await key(s, "Tab");
  assert.equal(await at(s), "First", "on from the last comes to the first, not to the page behind");
  await key(s, "Tab");
  await key(s, "Enter");
  assert.equal(await at(s), "Count 1", "the button pressed was drawn afresh and still has it");
  await key(s, "Tab");
  await key(s, "Enter");
  assert.equal(await at(s), "Open", "what opened the window has it again");
  await key(s, "Tab");
  assert.equal(await at(s), "Other", "with no window open Tab is the browser's own");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a window that puts the keyboard in its own field keeps its choice", async () => {
  const s = await openSurface("demo");
  await s.page.evaluate(() => {
    const w = document.body.appendChild(document.createElement("div"));
    w.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Search"><button>Close</button><input aria-label="Words"></div>';
    w.querySelector("input")!.focus();
  });
  assert.equal(await at(s), "Words");
  await s.close();
});

test("phone: a page of the settings keeps the keyboard, Escape closes it and gives it back", async () => {
  const s = await openSurface("phone", { view: "settings", size: { width: 420, height: 860 } });
  const part = await s.page.evaluate(() => document.querySelector<HTMLElement>('.v2 [data-a="setp"]')!.dataset["p"]);
  await s.press(`[data-a="setp"][data-p="${part}"]`, "Enter");
  await s.waitFor('[role="dialog"][aria-modal="true"]');
  const inside = (): Promise<boolean> => s.page.evaluate(() => !!document.activeElement?.closest('[aria-modal="true"]'));
  await at(s);
  assert.equal(await inside(), true);
  for (let i = 0; i < 12; i++) {
    await key(s, "Tab");
    assert.equal(await inside(), true, `Tab ${i + 1} stays in the window`);
  }
  await key(s, "Escape");
  await at(s);
  assert.equal(await s.count('[role="dialog"]'), 0);
  assert.equal(await s.page.evaluate(() => (document.activeElement as HTMLElement).dataset["p"]), part);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
