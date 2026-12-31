// One long hold never answers two separate asks: the next bar needs its own fresh press.
// @reads /ui/src/v2/room/ask-hold.ts
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

// the listener alone, with a short hold and its own clock
const page = `
import { askHold } from "./ask-hold.ts";
const root = document.createElement("div");
document.body.replaceChildren(root);
const bar = (id) => '<div class="askbar" style="width:300px;height:60px" data-bar="' + id + '" data-ms="300" aria-label="Request ' + id + '"><button data-holdkey>Hold</button></div>';
root.innerHTML = bar("a");
window.t = 0; window.yes = [];
window.hold = askHold(root, { now: () => window.t, busy: () => false, yes: (id) => window.yes.push(id) });
window.hold.check();
window.next = () => { root.innerHTML = bar("b"); window.hold.check(); window.t += 1000; };
`;

test("a Space or a finger still down after the yes does not hold the next bar", async () => {
  const { outputFiles } = await build({ stdin: { contents: page, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  const s = await openSurface("room", { view: "room", id: "c:th_hold_bar" });
  await s.page.addScriptTag({ content: outputFiles[0]!.text });
  const yes = (): Promise<string[]> => s.page.evaluate(() => (window as unknown as { yes: string[] }).yes);
  const clock = (ms: number): Promise<void> => s.page.evaluate((n) => void ((window as unknown as { t: number }).t += n), ms);
  const next = (): Promise<void> => s.page.evaluate(() => (window as unknown as { next(): void }).next());
  const answered = (n: number) => s.page.waitForFunction((k) => (window as unknown as { yes: string[] }).yes.length === k, n);

  await clock(1000);
  await s.page.keyboard.down("Space");
  await answered(1);
  await next();
  await s.page.keyboard.down("Space"); // the key is still down: this is a repeat
  await s.page.waitForTimeout(700);
  assert.deepEqual(await yes(), ["a"]);
  await s.page.keyboard.up("Space");
  await s.page.keyboard.down("Space");
  await answered(2);
  assert.deepEqual(await yes(), ["a", "b"], "a fresh press answers the next one");
  await s.page.keyboard.up("Space");

  await s.page.evaluate(() => { (window as unknown as { yes: string[] }).yes.length = 0; });
  await clock(10_000);
  await next();
  const box = (await s.page.locator(".askbar").boundingBox())!;
  await s.page.mouse.move(box.x + 200, box.y + 30);
  await s.page.mouse.down();
  await answered(1);
  await next();
  await s.page.mouse.move(box.x + 210, box.y + 30);
  await s.page.waitForTimeout(700);
  assert.deepEqual(await yes(), ["b"], "the finger stayed down: nothing more is answered");
  await s.page.mouse.up();
  await s.close();
});
