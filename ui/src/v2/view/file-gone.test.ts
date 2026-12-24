// A file that cannot be opened says so: the page is never left empty. Its own file, beside view.test.ts, which already uses most of its time.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";

after(async () => {
  await closeBrowser();
});

test("a file that is gone or closed to this person says so instead of an empty page", async () => {
  for (const id of ["refused", "nothing-here"]) {
    const h = await openSurface(import.meta.dirname, { view: "file", id });
    await h.ready();
    assert.match(await h.page.locator(".vvw").first().innerText(), /This file is not here, or you may not see it\./);
    await h.close();
  }
});

test("a file that could not be fetched says so and can be tried again, never that it is gone", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "cut" });
  await h.ready();
  const page = h.page.locator(".vvw").first();
  assert.match(await page.innerText(), /Couldn’t reach Vyre\./);
  assert.doesNotMatch(await page.innerText(), /not here/);
  await page.getByText("Try again").click();
  await h.page.waitForFunction(() => !document.querySelector(".vvw")!.textContent!.includes("reach Vyre"));
  await h.close();
});
