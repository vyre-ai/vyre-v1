// The files that belong to a row, on its page, and signing a PDF from there: what the person sees and what reaches the Space.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

after(async () => {
  await closeBrowser();
});

const open = async (id: string, theme?: "dark" | "light"): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: "row", id, ...(theme ? { theme } : {}) });
  await h.ready();
  return h;
};
type Loc = ReturnType<Harness["page"]["locator"]>;
const files = (h: Harness): Loc => h.page.locator(".rw-files");
const file = (h: Harness, name: string): Loc => files(h).locator(".rw-file").filter({ hasText: name });
const sheet = (h: Harness): Loc => h.page.getByRole("dialog");
const sent = async (h: Harness, a: string): Promise<Record<string, unknown>[]> => (await h.acts()).filter((x) => x.a === a).map((x) => x.input as Record<string, unknown>);

test("a row shows its files; a PDF there is sent for signature and stays tied to the row", async () => {
  const h = await open("leads~northgate");
  await files(h).getByRole("heading", { name: "Files" }).waitFor();
  // a spreadsheet can not be signed, so nothing offers it
  await file(h, "seats.xlsx").waitFor();
  assert.equal(await file(h, "seats.xlsx").getByRole("button").count(), 1);
  await file(h, "Offer.pdf").getByRole("button", { name: "Send for signature" }).click();
  const s = sheet(h);
  await s.getByLabel("Signer 1 name").fill("Andrea Lindahl");
  await s.getByRole("button", { name: "Send", exact: true }).click();
  await s.getByRole("heading", { name: "Sent" }).waitFor();
  await s.getByRole("button", { name: "Done" }).click();
  await file(h, "Offer.pdf").getByText("Waiting for Andrea").waitFor();
  const [input] = await sent(h, "sign.send");
  assert.equal(input?.["recordId"], "northgate");
  assert.equal(input?.["fileId"], "row-offer");
});

test("a note arriving while someone fills in the window does not close it", async () => {
  const h = await open("leads~northgate");
  await file(h, "Offer.pdf").getByRole("button", { name: "Send for signature" }).click();
  await sheet(h).getByLabel("Signer 1 name").fill("Andrea");
  // the page draws itself again
  await h.page.evaluate(() => (window as unknown as { __v2: { surface: { update(n: object): void } } }).__v2.surface.update({}));
  assert.equal(await sheet(h).getByLabel("Signer 1 name").inputValue(), "Andrea");
  await h.page.keyboard.press("Escape");
  // the cursor is back on what opened it, and a redraw leaves it there
  await h.page.evaluate(() => (window as unknown as { __v2: { surface: { update(n: object): void } } }).__v2.surface.update({}));
  assert.equal(await h.page.evaluate(() => document.activeElement?.textContent), "Send for signature");
});

test("a request about a file kept elsewhere is shown too, and a signed copy is not offered for signing again", async () => {
  const h = await open("leads~northgate");
  await file(h, "Terms.pdf").getByText("Waiting for Andrea").waitFor();
  await file(h, "Contract, signed.pdf").waitFor();
  assert.equal(await file(h, "Contract, signed.pdf").getByRole("button").count(), 1);
  await file(h, "Terms.pdf").getByRole("button", { name: "Terms.pdf" }).click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "file", id: "row-terms" });
});

test("many files: the newest five, more on a press", async () => {
  const h = await open("leads~many");
  await files(h).getByRole("button", { name: "Show more" }).waitFor();
  assert.equal(await files(h).locator(".rw-file").count(), 5);
  await files(h).getByRole("button", { name: "Show more" }).click();
  assert.equal(await files(h).locator(".rw-file").count(), 25);
  assert.equal(await files(h).getByText("Only the newest").count(), 0);
});

test("no files, files that may not be read, and files that could not be read", async () => {
  const none = await open("leads~nofiles");
  await files(none).getByText("No files yet.").waitFor();
  const closed = await open("leads~closedfiles");
  await closed.page.getByRole("heading", { name: "Kept by" }).waitFor();
  await closed.page.waitForFunction(() => document.querySelector(".rw-files")?.childElementCount === 0);
  const broken = await open("leads~brokenfiles");
  await files(broken).getByRole("button", { name: "Try again" }).click();
  await file(broken, "Offer.pdf").waitFor();
});

test("a file name is only text", async () => {
  const h = await open("leads~hostilefiles");
  await files(h).locator(".rw-file").first().waitFor();
  assert.match(await files(h).innerText(), /<img/);
  assert.equal(await h.page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn), undefined);
});

test("a row that can not be shown says why, where it can be seen", async () => {
  const said = async (id: string, theme?: "dark"): Promise<{ words: string; again: number }> => {
    const h = await open(id, theme);
    const line = h.page.getByRole("alert");
    await line.waitFor();
    const at = await line.boundingBox();
    const view = h.page.viewportSize();
    assert.ok(at && view && at.y >= 0 && at.y + at.height <= view.height, `${id}: the sentence is inside the window`);
    assert.equal(await h.page.getByRole("button", { name: "Back to the list" }).count(), 1);
    return { words: await line.innerText(), again: await h.page.getByRole("button", { name: "Try again" }).count() };
  };
  // trying again does not bring back what is gone; a link whose list nobody knows has an empty list name
  for (const id of ["leads~gonerow", "~rec_1"]) assert.deepEqual(await said(id), { words: "This is not here, or you may not see it.", again: 0 }, id);
  assert.deepEqual(await said("leads~brokenrow", "dark"), { words: "Something went wrong.", again: 1 });
});
