// What a person was doing on the goal page stays when the page is drawn again: the place of the keyboard, half-typed words, an open fold. In a real browser, because only that moves the focus.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

/** The same drawing a change in the goal causes while someone reads. */
const redraw = (s: Opened): Promise<void> => s.page.evaluate<void>("window.__v2.surface.update({})");
const focused = (s: Opened): Promise<string> => s.page.evaluate<string>("(() => { const a = document.activeElement; return a && a !== document.body ? [a.dataset.ga ?? Object.keys(a.dataset)[0], a.dataset.k ?? ''].join(' ').trim() : 'nothing' })()");
const goal = async (start: string[]): Promise<Opened> => {
  const s = await openSurface("goal", { view: "goal", id: "calls", start });
  await s.waitFor("[data-ga=tab]");
  return s;
};

test("a press with the keyboard keeps the keyboard on what was pressed", async () => {
  const s = await goal(["tab=activity"]);
  await s.waitFor("[data-ga=fold]");
  const key = await s.page.evaluate<string>("document.querySelector('[data-ga=fold]').dataset.k");
  await s.press("[data-ga=fold]", "Enter");
  assert.equal(await focused(s), `fold ${key}`);
  assert.equal(await s.count("[data-ga=fold][aria-expanded=true]"), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("after Show earlier the keyboard is where the older days begin, not at the top of the page", async () => {
  const s = await goal(["tab=activity"]);
  await s.waitFor("[data-ga=earlier]");
  await s.press("[data-ga=earlier]", "Enter");
  await s.page.waitForFunction(() => !document.querySelector("[data-ga=earlier]"));
  assert.match(await focused(s), /^fold act:/);
  await s.close();
});

test("a half-typed budget is not saved by a change in the goal, and the words and the cursor stay", async () => {
  const s = await goal(["tab=plan"]);
  await s.click("[data-ga=edbud]");
  await s.fill("[data-bud]", "9");
  await s.page.evaluate("document.querySelector('[data-bud]').value = '1234'; document.querySelector('[data-bud]').setSelectionRange(1, 2)");
  await redraw(s);
  assert.equal((await s.calls()).some((c) => c.name === "goal.budget"), false);
  assert.equal(await focused(s), "bud");
  assert.equal(await s.page.evaluate("(() => { const i = document.querySelector('[data-bud]'); return [i.value, i.selectionStart, i.selectionEnd].join(' ') })()"), "1234 1 2");
  await s.press("[data-bud]", "Enter");
  await s.waitFor("[data-ga=edbud]");
  assert.deepEqual((await s.calls()).filter((c) => c.name === "goal.budget").map((c) => (c.input as { value: number }).value), [1234]);
  await s.close();
});

test("a half-typed line for the board stays, and is gone once it was added", async () => {
  const s = await goal(["tab=board"]);
  await s.waitFor("[data-addf]");
  await s.fill("[data-addf]", "Only clinics");
  await redraw(s);
  assert.equal(await s.page.evaluate("document.querySelector('[data-addf]').value"), "Only clinics");
  await s.press("[data-addf]", "Enter");
  await s.page.waitForFunction(() => (document.querySelector("[data-addf]") as HTMLInputElement | null)?.value === "");
  assert.equal(await focused(s), "addf");
  await s.close();
});

/** What a browser does when another window or tab comes in front: the field hears that it lost the keyboard, and is still the one in use when the person comes back. */
const lookElsewhere = (s: Opened, field: string): Promise<void> =>
  s.page.evaluate<void>(`(() => { const i = document.querySelector("${field}"); for (const [t, bubbles] of [["blur", false], ["focusout", true]]) i.dispatchEvent(new FocusEvent(t, { bubbles })); })()`);

for (const [what, button, field, query] of [
  ["budget", "[data-ga=edbud]", "[data-bud]", "goal.budget"],
  ["rule", "[data-ga=editlim]", "[data-lim]", "goal.limit"],
] as const) {
  test(`a half-typed ${what} is not saved by a look at another tab, and is still there after it`, async () => {
    const s = await goal(["tab=plan"]);
    if (what === "rule") await s.click("[data-ga=fold][data-k='p:limits']");
    await s.click(button);
    await s.fill(field, "6");
    await lookElsewhere(s, field);
    await redraw(s);
    assert.equal((await s.calls()).some((c) => c.name === query), false);
    assert.equal(await s.page.evaluate(`document.querySelector("${field}")?.value`), "6");
    await s.press(field, "Enter");
    await s.waitFor(button);
    assert.equal((await s.calls()).filter((c) => c.name === query).length, 1);
    await s.close();
  });
}

test("a click elsewhere on the page still saves the budget", async () => {
  const s = await goal(["tab=plan"]);
  await s.click("[data-ga=edbud]");
  await s.fill("[data-bud]", "700");
  await s.click("[data-ga=tab][data-k=overview]");
  assert.deepEqual((await s.calls()).filter((c) => c.name === "goal.budget").map((c) => (c.input as { value: number }).value), [700]);
  await s.close();
});

test("a line for the board that could not be saved comes back, and the page says so", async () => {
  const s = await goal(["tab=board"]);
  await s.waitFor("[data-addf]");
  await s.page.evaluate("window.__v2.surface.update({ data: { get: () => Promise.reject(new Error()), act: () => Promise.reject(new Error()), watch: () => () => {} } })");
  for (let i = 0; i < 2; i++) {
    await s.fill("[data-addf]", "Decided: only clinics");
    await s.press("[data-addf]", "Enter");
    await s.waitFor("[role=status]:has-text(\"could not be added\")");
    assert.equal(await s.page.evaluate("document.querySelector(\"[data-addf]\").value"), "Decided: only clinics");
  }
  // the person may throw it away: once emptied it stays empty
  await s.fill("[data-addf]", "");
  await redraw(s);
  assert.equal(await s.page.evaluate("document.querySelector(\"[data-addf]\").value"), "");
  await s.close();
});
