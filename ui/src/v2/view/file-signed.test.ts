// Following a request that is out, from the file page: what the person sees and what reaches the Space.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

after(async () => {
  await closeBrowser();
});

const open = async (id: string): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: "file", id });
  await h.ready();
  return h;
};
const strip = (h: Harness): ReturnType<Harness["page"]["locator"]> => h.page.locator(".v2-sign.sgn-at");
const sheet = (h: Harness): ReturnType<Harness["page"]["locator"]> => h.page.getByRole("dialog");
/** What the last action was given. */
const sent = async (h: Harness, a: string): Promise<Record<string, unknown>[]> => (await h.acts()).filter((x) => x.a === a).map((x) => x.input as Record<string, unknown>);

test("a waiting request can be reminded and cancelled; cancelling asks first", async () => {
  const h = await open("agreement-waiting");
  const at = strip(h);
  await at.getByText("Waiting for Andrea").waitFor();
  await at.getByRole("button", { name: "Remind" }).click();
  await sheet(h).getByText("The old link no longer works.").waitFor();
  // Ilian was added first but signs second: a reminder names Andrea by her own number, not by her place in the list
  assert.deepEqual((await sent(h, "sign.remind")).map((x) => x["signer"]), [1]);
  await sheet(h).getByRole("button", { name: "Done" }).click();
  await at.getByRole("button", { name: "Cancel" }).click();
  assert.deepEqual(await sent(h, "sign.cancel"), []);
  await at.getByRole("button", { name: "Keep it" }).click();
  await at.getByRole("button", { name: "Cancel" }).click();
  await at.getByRole("button", { name: "Cancel the request" }).click();
  await at.getByText("Cancelled").waitFor();
  assert.equal((await sent(h, "sign.cancel")).length, 1);
  await at.getByRole("button", { name: "Send again" }).waitFor();
  await h.close();
});

test("a signed file opens its signed copy; other kinds of file have nothing to sign", async () => {
  const h = await open("agreement-signed");
  await strip(h).getByText(/^Signed on /).waitFor();
  await strip(h).getByRole("button", { name: "Open signed copy" }).click();
  assert.deepEqual((await h.log()).filter((x) => x.kind === "open").map((x) => x.v), [{ kind: "file", id: "fil_signed" }]);
  await h.close();
  const doc = await open("pricing");
  assert.equal(await strip(doc).count(), 0);
  await doc.close();
});

test("names from outside are only text, and the line stays when the file is drawn again", async () => {
  const h = await open("agreement-hostile");
  await strip(h).getByText(/declined/).waitFor();
  assert.equal(await h.page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn), undefined);
  assert.match(await strip(h).innerText(), /<img/);
  await h.page.locator("[data-a=vers]").first().click();
  await strip(h).getByText(/declined/).waitFor();
  await h.close();
});
