// New folder, rename, move and delete on the Files screen, as a person meets them, each with Undo.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);
const front = async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".fd .pk");
  return s;
};
const website = async () => {
  const s = await front();
  await s.click(".fo[data-name=\"Website\"]");
  await s.click(".fcall");
  await s.waitFor(".fc[data-name=\"Pricing page\"]");
  return s;
};
type S = Awaited<ReturnType<typeof front>>;
const tile = (s: S, name: string) => s.page.locator(`.col [data-a="open"][data-name="${name}"]`);
const menu = async (s: S, name: string, item: string) => {
  await tile(s, name).click({ button: "right" });
  await s.page.locator(".mn7 [role=menuitem]", { hasText: item }).click();
};
const said = (s: S, text: string) => s.page.locator(".ntf", { hasText: text }).waitFor();
const undo = (s: S) => s.page.locator(".ntf [data-a=\"undo\"]").click();
const gone = (s: S, name: string) => tile(s, name).waitFor({ state: "detached" });

test("the plus makes a folder and asks its name in place", async () => {
  const s = await website();
  await s.click(".fadd>summary");
  await s.page.locator("[aria-label=\"New folder\"]").click();
  const field = s.page.locator("input.rn");
  await field.waitFor();
  assert.equal(await field.inputValue(), "New folder");
  await s.page.keyboard.type("Drafts");
  await s.page.keyboard.press("Enter");
  await tile(s, "Drafts").waitFor();
  await said(s, "Made the folder Drafts.");
  await undo(s);
  await gone(s, "Drafts");
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("right click renames, and Undo gives the old name back", async () => {
  const s = await website();
  await menu(s, "Pricing page", "Rename");
  await s.page.keyboard.type("Prices");
  await s.page.keyboard.press("Enter");
  await tile(s, "Prices").waitFor();
  await said(s, "Pricing page is now Prices.");
  await undo(s);
  await tile(s, "Pricing page").waitFor();
  await s.page.close();
});

test("Escape while naming keeps the old name and stays in the folder", async () => {
  const s = await website();
  await tile(s, "Pricing page").press("F2");
  await s.page.keyboard.type("Nope");
  await s.page.keyboard.press("Escape");
  await tile(s, "Pricing page").waitFor();
  assert.equal(await s.page.locator("input.rn").count(), 0);
  assert.equal(await s.page.locator(".cr h1").innerText(), "Website");
  await s.page.close();
});

test("Move to lists the folders, moves it, and Undo brings it back", async () => {
  const s = await website();
  await menu(s, "Pricing page", "Move to");
  await s.page.locator(".mn7 [role=menuitem]", { hasText: "Demo calls" }).click();
  await gone(s, "Pricing page");
  await said(s, "Moved Pricing page to Demo calls.");
  await undo(s);
  await tile(s, "Pricing page").waitFor();
  await s.page.close();
});

test("Delete asks first, says it is kept, and Undo restores it", async () => {
  const s = await website();
  await tile(s, "Pricing page").press("Delete");
  await s.page.locator(".mn7", { hasText: "Delete Pricing page? It is kept for 30 days." }).waitFor();
  await s.page.locator(".mn7 button", { hasText: "Cancel" }).click();
  assert.equal(await tile(s, "Pricing page").count(), 1);
  await menu(s, "Pricing page", "Delete");
  await s.page.locator(".mn7 button", { hasText: "Delete" }).click();
  await gone(s, "Pricing page");
  await said(s, "Deleted Pricing page. Kept for 30 days.");
  await undo(s);
  await tile(s, "Pricing page").waitFor();
  await s.page.close();
});

test("places that stay put offer no rename, move or delete", async () => {
  const s = await front();
  for (const name of ["Company", "Personal"]) {
    await tile(s, name).click({ button: "right" });
    assert.deepEqual(await s.page.locator(".mn7 [role=menuitem]").allInnerTexts(), ["Open"]);
    await s.page.keyboard.press("Escape");
  }
  await s.page.close();
});

test("a new folder asked for on the front is made in your own folder", async () => {
  const s = await front();
  await s.click(".fadd>summary");
  await s.page.locator("[aria-label=\"New folder\"]").click();
  await s.page.locator("input.rn").waitFor();
  assert.equal(await s.page.locator(".cr h1").innerText(), "Personal");
  await s.page.close();
});

test("a second and a third new folder are made at the first try", async () => {
  const s = await website();
  for (const name of ["New folder", "New folder 2", "New folder 3"]) {
    await s.click(".fadd>summary");
    await s.page.locator('[aria-label="New folder"]').click();
    await s.page.locator("input.rn").waitFor();
    assert.equal(await s.page.locator("input.rn").inputValue(), name);
    await s.page.keyboard.press("Escape");
    await tile(s, name).waitFor();
  }
  assert.equal((await s.calls()).filter((c) => c.name === "files.place.newFolder").length, 3, "no name is tried that is already on the screen");
  await s.page.close();
});

test("when the product refuses, its words are shown and nothing changes", async () => {
  const s = await website();
  await menu(s, "Pricing page", "Rename");
  await s.page.keyboard.type("Home page copy");
  await s.page.keyboard.press("Enter");
  await said(s, "That name is already in this folder.");
  // the field keeps what was typed, to be changed; Escape leaves the old name
  assert.equal(await s.page.locator("input.rn").inputValue(), "Home page copy");
  await s.page.keyboard.press("Escape");
  await tile(s, "Pricing page").waitFor();
  assert.equal(await tile(s, "Home page copy").count(), 1);
  await s.page.close();
});

test("each file has a More button that opens its menu, so nobody has to know the right click", async () => {
  const s = await website();
  const dots = s.page.locator(`[aria-label="More for Pricing page"]`);
  const [t, d] = [await tile(s, "Pricing page").boundingBox(), await dots.boundingBox()];
  assert.ok(t && d && d.x > t.x && d.x + d.width <= t.x + t.width, "the button sits on its own file");
  await dots.click();
  const items = await s.page.locator(".mn7 [role=menuitem]").allInnerTexts();
  assert.deepEqual(items, ["Open", "Rename", "Move to", "Share", "Delete"]);
  await s.page.locator(".mn7 [role=menuitem]", { hasText: "Rename" }).click();
  await s.page.locator("input.rn").waitFor();
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("the folder you are in has a Share button, and the front page has none", async () => {
  const s = await front();
  const share = s.page.locator("[aria-label=\"Share this folder\"]");
  assert.equal(await share.count(), 0);
  await s.click(".fo[data-name=\"Website\"]");
  await s.click(".fcall");
  await share.click();
  await s.page.getByRole("dialog").getByText("Website").first().waitFor();
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});
