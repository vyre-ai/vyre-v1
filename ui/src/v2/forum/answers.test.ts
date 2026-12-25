// Nods beside the heart, and the choices a question offers.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/render.ts
// @reads /ui/src/v2/forum/choices.ts
// @reads /ui/src/v2/forum/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import manifest from "../../../../manifests/forum.ts";
import { NODS } from "./render.ts";

test.after(closeBrowser);

test("a nod shows who made it beside the heart, and is not counted as a like", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".f-pt");
  const row = ".f-ac:has(.f-saw)";
  assert.match(await s.text(`${row} .f-saw`), /^Got it: \S+/);
  assert.equal((await s.text(`${row} [data-a=like]`)).trim(), "2");
  await s.click(`${row} [data-a=like]`);
  await s.page.waitForFunction(() => document.querySelector(".f-ac:has(.f-saw) [data-a=like]")?.textContent?.trim() === "3");
  assert.match(await s.text(`${row} .f-saw`), /^Got it: \S+/);
  await s.close();
});

test("every reaction the Forum takes is either the heart or a nod the screen can name", () => {
  const react = manifest.capabilities.find((c) => c.name === "forum.react")!;
  const takes = (react.input as { properties: { reaction: { enum: string[] } } }).properties.reaction.enum;
  assert.deepEqual([...Object.keys(NODS), "agree"].sort(), [...takes].sort());
});

test("a choice on a question is picked with one press, moved with another, and taken back", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".f-ch");
  const rows = () => s.page.evaluate<string>("[...document.querySelectorAll('.f-ch button')].map((b) => b.textContent + ':' + b.getAttribute('aria-pressed')).join('|')");
  const press = async (n: number, want: string) => {
    await s.click(`.f-ch button:nth-child(${n})`);
    await s.page.waitForFunction(new Function(`return [...document.querySelectorAll('.f-ch button')].map((b) => b.textContent + ':' + b.getAttribute('aria-pressed')).join('|') === ${JSON.stringify(want)}`) as () => unknown);
  };
  assert.equal(await rows(), "Send in the morning1:false|Send after lunch:false");
  await press(2, "Send in the morning1:false|Send after lunch1:true");
  await press(1, "Send in the morning2:true|Send after lunch:false");
  await press(1, "Send in the morning1:false|Send after lunch:false");
  assert.ok((await s.page.url()).length && !(await s.count(".f-rw.big")), "a press on a choice does not open the post");
  await s.close();
});
