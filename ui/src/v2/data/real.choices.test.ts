// Choices, checkboxes and wide tables of a company's own table. The other parts are real.test.ts and real.values.test.ts: each file stays well under the 30 seconds a file may take.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser } from "../library/test-compat.ts";
import { box, lastValue, live, sent, type } from "./tests/real.kit.ts";

after(async () => {
  await closeBrowser();
});

test("a choice is shown by its title, offers every choice the server knows, and saves the key", async () => {
  const h = await live();
  assert.equal((await box(h, "status").innerText()).trim(), "Active customer");
  await box(h, "status").click();
  await box(h, "status").click();
  const list = h.page.locator(".tb-opt");
  await list.first().waitFor();
  assert.deepEqual(await list.allInnerTexts(), ["New lead", "Active customer", "Left us"]);
  assert.equal(await h.page.locator("input.tb-ed").inputValue(), "Active customer", "the box shows the name too");
  assert.equal(
    await h.page.locator(".tb-opt.on").innerText(),
    "Active customer",
    "the list starts at what the cell holds",
  );
  await list.filter({ hasText: "Left us" }).click();
  await h.page.waitForFunction("window.__sent.length === 1");
  assert.equal(await lastValue(h), "gone");
  assert.equal((await box(h, "status").innerText()).trim(), "Left us");
  await h.page.locator('[data-a="fundo"]').click();
  await h.page.waitForFunction("window.__sent.length === 2");
  assert.equal(await lastValue(h), "active");
  await h.close();
});

test("groups of a choice carry its titles, in the order the company gave them", async () => {
  const h = await live();
  await h.page.getByRole("button", { name: "Group by" }).click();
  await h.page.locator('[data-a="mpick"]').filter({ hasText: "Status" }).first().click();
  const text = await h.page.locator(".v2-data").innerText();
  assert.ok(text.indexOf("New lead") >= 0 && text.indexOf("New lead") < text.indexOf("Active customer"), text);
  await h.close();
});

test("a checkbox is Yes or No and saves true or false", async () => {
  const h = await live();
  assert.equal((await box(h, "added_paid").innerText()).trim(), "No");
  await type(h, "added_paid", "yes");
  await h.page.waitForFunction("window.__sent.length === 1");
  assert.equal(await lastValue(h), true);
  assert.equal((await box(h, "added_paid").innerText()).trim(), "Yes");
  await h.close();
});

test("a column with several choices shows their titles and takes no typed text", async () => {
  const h = await live();
  assert.equal((await box(h, "added_tags").innerText()).trim(), "Press, Partner");
  await box(h, "added_tags").click();
  await box(h, "added_tags").click();
  await h.page.keyboard.type("x");
  await h.page.keyboard.press("Enter");
  assert.equal(await h.page.locator("input.tb-ed").count(), 0);
  assert.equal((await sent(h)).length, 0);
  await h.close();
});

test("a table wider than the page scrolls sideways to its last column, and the rows reach as far as the columns", async () => {
  const h = await live();
  const last = box(h, "added_paid");
  await h.page.evaluate("document.querySelector('.v2-data').style.overflow = ''"); // the test page's own frame forbids it, a window in the product does not
  await box(h, "company").hover();
  await h.page.mouse.wheel(900, 0); // a person's wheel: a script can move a page that a person can not
  await h.page.waitForFunction("document.querySelector('.v2-data').scrollLeft > 0");
  const seen = await last.evaluate((e) => {
    const c = e.getBoundingClientRect();
    const row = (e.closest(".tb-tr") as HTMLElement).getBoundingClientRect();
    return { inPage: c.right <= innerWidth + 1, inRow: c.right <= row.right + 1 };
  });
  assert.deepEqual(seen, { inPage: true, inRow: true });
  await h.close();
});

test("in dark the marked line of a choice list differs from the list", async () => {
  const h = await live({ theme: "dark" });
  await box(h, "status").click();
  await box(h, "status").click();
  const on = h.page.locator(".tb-opt.on");
  await on.waitFor();
  const [line, list] = await on.evaluate((e) => [
    getComputedStyle(e).backgroundColor,
    getComputedStyle(e.parentElement as HTMLElement).backgroundColor,
  ]);
  assert.notEqual(line, list);
  await h.close();
});

// ---- money, people and times, which the server keeps in shapes of their own
