// The top row in a narrow window: the Space keeps its whole name beside the three counts.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeBrowser, open } from "./harness.ts";

after(closeBrowser);

const cut = (): boolean => {
  const name = document.querySelector<HTMLElement>(".sg-top>.sg-space>span") ?? document.querySelector<HTMLElement>(".sg-top>.sg-space");
  return !name || name.scrollWidth > name.clientWidth;
};

test("the Space's name is whole at 390 wide, and Forward is back on a wide window", async () => {
  const narrow = await open({ width: 390, height: 844 });
  assert.equal(await narrow.page.evaluate(cut), false);
  assert.equal(await narrow.page.locator(".sg-top .x7-back").isVisible(), true);
  await narrow.close();
  const wide = await open({ width: 1200, height: 800 });
  assert.equal(await wide.page.locator(".sg-top .x7-fwd").isVisible(), true);
  await wide.close();
});
