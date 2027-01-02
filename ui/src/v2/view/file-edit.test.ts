// A file of words is changed on its own page: Edit, type, Save. It never leaves 2.0.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";
import { fileOf } from "./live.ts";

after(async () => {
  await closeBrowser();
});

test("Edit shows the words, Save sends them with the version they are from", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "checkprices" });
  await h.ready();
  await h.page.locator(`[data-a="editask"]`).click();
  assert.equal(await h.page.locator("[data-edit]").inputValue(), "const price = 49;\nconsole.log(price);\n");
  await h.page.locator("[data-edit]").fill("const price = 59;\n");
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Saved check-prices.js.").waitFor();
  const sent = (await h.acts()).filter((a) => a.a === "file.write").map((a) => a.input);
  assert.deepEqual(sent, [{ file: "checkprices", text: "const price = 59;\n", base: 3 }]);
  assert.equal(await h.page.locator("[data-edit]").count(), 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("Escape keeps changed words, Cancel throws them away and sends nothing", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "checkprices" });
  await h.ready();
  await h.page.locator(`[data-a="editask"]`).click();
  await h.page.locator("[data-edit]").fill("</textarea><img src=x onerror=alert(1)>");
  await h.page.keyboard.press("Escape");
  assert.equal(await h.page.locator("[data-edit]").inputValue(), "</textarea><img src=x onerror=alert(1)>");
  await h.page.locator(`[data-a="editno"]`).click();
  assert.equal(await h.page.locator("[data-edit]").count(), 0);
  assert.equal((await h.acts()).filter((a) => a.a === "file.write").length, 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("Edit is offered only for words this person may change, and not for other kinds", () => {
  const file = { fileId: "f1", folderId: "d1", name: "a.md", kind: "markdown", size: 1, version: 4, updatedAt: 1, updatedBy: "u" };
  assert.deepEqual(fileOf({ file, text: "# a", canEdit: true }).edit, { text: "# a", base: 4 });
  assert.equal(fileOf({ file, text: "# a", canEdit: false }).edit, undefined);
  assert.equal(fileOf({ file, canEdit: true }).edit, undefined);
  assert.deepEqual(fileOf({ file: { ...file, name: "AGENT.md" }, text: "# a", canEdit: true }).edit, { text: "# a", base: 4, checked: true });
  assert.equal(fileOf({ file: { ...file, name: "a.pdf", kind: "pdf" }, text: "words", canEdit: true }).edit, undefined);
});

test("Every line of a code file starts at the same place, beside its number", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "checkprices" });
  await h.ready();
  const starts = await h.page.evaluate(() => [...document.querySelectorAll(".code .cd code")].map((c) => Math.round(c.getBoundingClientRect().left)));
  assert.ok(starts.length > 5);
  assert.equal(new Set(starts).size, 1, `lines start at ${[...new Set(starts)].join(", ")}`);
  await h.close();
});

type Page = Awaited<ReturnType<typeof openSurface>>;
const theirs = (h: Page, base: number) => h.page.evaluate((base) => void Object.assign(globalThis, { __theirs: { text: "OWNER LINE\n", base } }), base);
const writes = async (h: Page) => (await h.acts()).filter((a) => a.a === "file.write").map((a) => a.input);
const shows = (h: Page, id: string) => h.page.evaluate((id) => (window as unknown as { __surface: { update(p: object): void } }).__surface.update({ id }), id);

test("Words kept from before are not written over a newer version: both are shown, and the person chooses", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "checkprices" });
  await h.ready();
  await h.page.locator(`[data-a="editask"]`).click();
  await h.page.locator("[data-edit]").fill("BEA LINE\n");
  await theirs(h, 4);
  await shows(h, "pricing");
  await h.page.locator("[data-edit]").waitFor({ state: "detached" });
  await shows(h, "checkprices");
  await h.page.locator(`[data-a="editask"]`).click();
  assert.equal(await h.page.locator("[data-edit]").inputValue(), "BEA LINE\n");
  assert.equal(await h.page.locator("[data-theirs]").textContent(), "OWNER LINE\n");
  assert.equal(await h.page.locator(`[data-a="editok"]`).count(), 0);
  await h.page.locator("[data-edit]").press("Control+Enter");
  assert.deepEqual(await writes(h), []);
  await h.page.locator(`[data-a="editmine"]`).click();
  await h.page.getByText("Saved check-prices.js.").waitFor();
  assert.deepEqual(await writes(h), [{ file: "checkprices", text: "BEA LINE\n", base: 4 }]);
  await h.close();
});

test("A Save that is refused shows theirs beside the words typed, and writes nothing more", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "checkprices" });
  await h.ready();
  await h.page.locator(`[data-a="editask"]`).click();
  await h.page.locator("[data-edit]").fill("BEA LINE\n");
  await theirs(h, 4);
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.locator("[data-theirs]").waitFor();
  assert.equal(await h.page.locator("[data-edit]").inputValue(), "BEA LINE\n");
  await h.page.getByText("Somebody saved this file after you started. Nothing was written.", { exact: false }).waitFor();
  assert.equal((await writes(h)).length, 1);
  await h.close();
});

test("Undo does nothing when somebody saved after", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "checkprices" });
  await h.ready();
  await h.page.locator(`[data-a="editask"]`).click();
  await h.page.locator("[data-edit]").fill("MINE\n");
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Saved check-prices.js.").waitFor();
  await theirs(h, 5);
  await h.page.getByRole("button", { name: "Undo" }).click();
  await h.page.getByText("so nothing was undone", { exact: false }).waitFor();
  assert.equal((await h.acts()).filter((a) => a.a === "file.restore").length, 0);
  assert.deepEqual((await writes(h)).map((w) => (w as { base: number }).base), [3, 4]);
  await h.close();
});
