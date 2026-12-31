// The live board as somebody sees it: the drawing with the facts in it, the plain plan when there is none or it breaks, and nothing left once the project is lost.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Opened } from "../harness/browser.ts";
import { PICTURE_MAX, RUN_WITHIN_MS } from "./runner.ts";

test.after(closeBrowser);
const open = async (id: string, theme: "light" | "dark" = "light"): Promise<Opened> => {
  const s = await openSurface("board", { id, theme });
  await s.waitFor(".bd[data-ready]");
  return s;
};
type Win = { __board?: object; __v2: { provider: { act(a: string): Promise<unknown> } } };
const change = (s: Opened, js: string): Promise<unknown> => s.page.evaluate(`(globalThis.__board = ${js}, globalThis.__v2.provider.act("board.poke"))` as unknown as () => Win);
/** What the drawing itself shows: it stands in a frame of its own. */
const inside = async (s: Opened, word: string): Promise<void> => {
  type Frames = { frames(): { evaluate(js: string): Promise<string> }[] };
  for (let i = 0; i < 100; i++) {
    const texts = await Promise.all((s.page as unknown as Frames).frames().slice(1).map((f) => f.evaluate("document.body.innerText").catch(() => "")));
    if (texts.some((t) => t.includes(word))) return;
    await s.page.evaluate("new Promise(requestAnimationFrame)");
  }
  assert.fail(`the drawing never said: ${word}`);
};

const broke = async (s: Opened): Promise<unknown[]> => (await s.calls()).filter((c) => c.name === "board.broke").map((c) => c.input);

test("the lead's drawing is run on the facts, and Vyre builds the picture where no script can run", async () => {
  const s = await open("brooks");
  await inside(s, "Brooks onboarding: 2 at work");
  assert.equal(await s.page.evaluate("document.querySelector('.bd-frame').getAttribute('sandbox')"), "allow-same-origin");
  assert.equal(await s.count(".bd-run"), 0, "what ran the program is gone");
  assert.match(String(await s.page.evaluate("document.querySelector('.bd-frame').getAttribute('srcdoc')")), /http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
  await s.advance(RUN_WITHIN_MS + 1);
  assert.equal(await s.count(".bd-frame"), 1);
  assert.deepEqual(await broke(s), []);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("before there is a drawing the plain plan says who is on what", async () => {
  const s = await open("plain");
  await s.waitFor(".bd section");
  const text = await s.text();
  for (const word of ["Go live by 14 January", "Mira on Client portal", "Say yes to the welcome mail", "Import the contacts"]) assert.ok(text.includes(word), word);
  await s.close();
});

test("a project with nothing in it says so", async () => {
  const s = await open("empty");
  await s.waitFor(".bd-note");
  assert.match(await s.text(), /Nothing here yet/);
  await s.close();
});

test("a drawing that breaks gives way to the plain plan, the lead is told once, and its next version is shown again", async () => {
  const s = await open("broken");
  await s.waitFor(".bd-goal");
  assert.equal(await s.count(".bd-frame"), 0);
  assert.doesNotMatch(await s.text(), /secret words/);
  assert.deepEqual(await broke(s), [{ projectId: "broken", version: 1, why: "error" }], "a fixed word, and nothing the program said");
  await change(s, "{ version: 2 }");
  await inside(s, "Brooks onboarding");
  await s.close();
});

test("a drawing that never ends, answers with no picture or with far too much gives way too, each with its own word", async () => {
  const wide = `const draw = () => h("div", null, "x".repeat(${PICTURE_MAX + 1}))`;
  for (const [program, why] of [["const draw = () => { for (;;); }", "slow"], ["const draw = () => 7", "bad"], ["const draw = async () => h('p')", "bad"], ["postMessage({ why: 'my own words' }); const draw = () => 1", "bad"], [wide, "big"], ["const draw = (", "error"], ["", "error"]] as const) {
    const s = await open("brooks");
    await change(s, `{ version: 2, program: ${JSON.stringify(program || " ")} }`);
    if (why === "slow") {
      await s.page.waitForFunction(() => !!document.querySelector(".bd-run")); // it is never visible
      // scripts and nothing else: with the app's own origin the drawing could read what the app keeps in the browser
      assert.equal(await s.page.evaluate("document.querySelector('.bd-run').getAttribute('sandbox')"), "allow-scripts");
      await s.advance(RUN_WITHIN_MS);
    }
    await s.waitFor(".bd-goal");
    assert.deepEqual(await broke(s), [{ projectId: "brooks", version: 2, why }], program.slice(0, 60));
    await s.close();
  }
});

test("somebody who loses the project with the board open keeps nothing of it", async () => {
  for (const id of ["brooks", "plain"]) {
    const s = await open(id);
    if (id === "brooks") await inside(s, "Brooks onboarding");
    else await s.waitFor(".bd-goal");
    await change(s, "{ gone: true }");
    await s.page.waitForFunction(() => !document.querySelector(".bd-frame, .bd-goal"));
    assert.equal((await s.text()).trim(), "This board is not here.");
    await s.close();
  }
});

test("a drawing wears the colours of the look chosen in Vyre, and changes with it while the board is open", async () => {
  const s = await open("brooks", "dark");
  await inside(s, "Brooks onboarding");
  const ground = (): Promise<string> => s.page.evaluate<string>("(() => { const d = document.querySelector('.bd-frame').contentDocument; return d.defaultView.getComputedStyle(d.body).backgroundColor; })()");
  const app = (): Promise<string> => s.page.evaluate<string>("getComputedStyle(document.querySelector('.v2-board')).backgroundColor");
  const dark = await ground();
  assert.equal(dark, await app());
  await s.page.evaluate("globalThis.__v2.surface.update({ theme: 'light' })");
  assert.notEqual(await ground(), dark);
  assert.equal(await ground(), await app());
  await s.close();
});
