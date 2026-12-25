// What a person tells an agent from the tables really reaches one, and the page never claims more than that.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "../library/test-compat.ts";

after(closeBrowser);
const open = async (o: Parameters<typeof openSurface>[1]): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, o);
  await h.ready();
  return h;
};
type W = { __v2: { surface: { say?(t: string): boolean; update(c: unknown): void } } };
const asked = async (h: Harness): Promise<string[]> => (await h.log()).filter((x) => x.v["type"] === "asked").map((x) => String(x.v["text"]));

test("rows picked and a sentence typed: the words and the rows go to the agent, once, and no row's own text goes along", async () => {
  const h = await open({ view: "table", id: "customers" });
  const row = h.page.locator(".tb-tr[data-id]").first();
  const name = (await row.locator('.tb-c[data-c="0"]').innerText()).trim();
  await row.locator('.tb-ck').first().check();
  await h.page.locator("[data-a=bulk]").fill("write a check-in for these");
  await h.page.locator("[data-a=bsend]").click();
  await h.page.waitForFunction(() => !document.querySelector(".dt-bulk"));
  const said = await asked(h);
  assert.equal(said.length, 1);
  assert.match(said[0] ?? "", /^write a check-in for these\n\nTable: Customers \(customers\)\. 1 row: \S+$/);
  assert.ok(name.length > 2 && !said[0]?.includes(name), "a row's text is not put into an instruction");
  assert.ok(!/ask sent/i.test(await h.page.locator(".v2").first().innerText()));
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("where nobody can be asked, there is no box to ask in", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.page.locator(".tb-tr[data-id]").first().locator('.tb-ck').first().check();
  await h.page.waitForSelector("[data-a=bsend]");
  await h.page.evaluate(() => (window as unknown as W).__v2.surface.update({ askAgent: undefined }));
  assert.equal(await h.page.locator("[data-a=bulk], [data-a=bsend]").count(), 0);
  assert.ok((await h.page.locator(".dt-bulk").innerText()).includes("1 selected"), "the count and the way to clear it stay");
  await h.close();
});

test("a sentence typed over the tables or the places is left to the agent, and nothing is made up on the page", async () => {
  for (const view of ["tables", "mounts"]) {
    const h = await open({ view });
    const before = await h.page.locator(".v2").first().innerText();
    assert.equal(await h.page.evaluate(() => (window as unknown as W).__v2.surface.say?.("our suppliers and what we owe them") ?? false), false);
    assert.equal(await h.page.locator(".v2").first().innerText(), before);
    assert.deepEqual(await h.acts(), []);
    await h.close();
  }
});
