// Somebody who is already a member and has no agent of their own gets the first start: they make their Chief of Staff, and a reload puts them back on the step they were on.
import assert from "node:assert/strict";
import test from "node:test";
import { open, picture, step, toKey } from "./support/welcome-walk.ts";
import { joinMember, MEMBER_PASSWORD } from "./support/crm-journey-kit.ts";

test("a member with no agent makes one on the first start, and a reload keeps their step", async (t) => {
  const w = await open(t);
  if (!w) return;
  await w.page.goto(w.on);
  await toKey(w.page);
  await w.page.click(`.lay.on [data-a="kept"]`);
  await step(w.page, "face");
  await joinMember({ d: w.space, kind: "team" } as never, "mina", "Mina Ode");
  const page = await w.other();
  await page.goto(new URL("/v2", w.page.url()).href);
  const inputs = page.locator("input:visible");
  await inputs.nth(1).waitFor();
  await inputs.nth(0).fill("mina");
  await inputs.nth(1).fill(MEMBER_PASSWORD);
  await page.keyboard.press("Enter");
  await step(page, "face");
  await picture(page, "member-face");
  await page.fill(".lay.on .nm", "Pip");
  await page.click(".lay.on .go");
  await step(page, "ai");
  await page.reload();
  await step(page, "ai");
  assert.match(await page.innerText("body"), /Pip is asleep/);
  assert.deepEqual(w.broke, []);
});
