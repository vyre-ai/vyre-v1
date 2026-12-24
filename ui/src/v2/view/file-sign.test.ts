// Sending an open PDF for signature, and following it: what the person sees and what reaches the Space.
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

test("a PDF is sent to two people, one after another, and then says who it waits for", async () => {
  const h = await open("inv");
  await strip(h).getByRole("button", { name: "Send for signature" }).click();
  const s = sheet(h);
  await s.getByLabel("Signer 1 name").fill("Andrea Lindahl");
  await s.getByLabel("Signer 1 email").fill("andrea@lindahl.example");
  await s.getByRole("button", { name: "Add a signer" }).click();
  // what was typed is still there, and the new line has the cursor
  assert.equal(await s.getByLabel("Signer 1 name").inputValue(), "Andrea Lindahl");
  await h.page.keyboard.type("Ilian Ibarra");
  await s.getByLabel("Signer 2 email").fill("ilian@northwind.example");
  await s.getByLabel("Message").fill("Please sign by Friday.");
  await s.getByLabel("Days the link lasts").fill("14");
  await s.getByRole("button", { name: "Send", exact: true }).click();
  await s.getByRole("heading", { name: "Sent" }).waitFor();
  const words = await s.innerText();
  assert.match(words, /Emailed andrea@lindahl\.example/);
  assert.match(words, /Gets the link when Andrea has signed/);
  assert.equal(await s.getByRole("button", { name: /Copy .*link/ }).count(), 1);
  const [input] = await sent(h, "sign.send");
  assert.deepEqual(input?.["signers"], [
    { name: "Andrea Lindahl", email: "andrea@lindahl.example", order: 1 },
    { name: "Ilian Ibarra", email: "ilian@northwind.example", order: 2 },
  ]);
  assert.equal(input?.["message"], "Please sign by Friday.");
  assert.equal(input?.["expiresInDays"], 14);
  await s.getByRole("button", { name: "Done" }).click();
  await strip(h).getByText("Waiting for Andrea and Ilian").waitFor();
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("what is missing is said beside the person it is about, and nothing is sent", async () => {
  const h = await open("inv");
  await strip(h).getByRole("button", { name: "Send for signature" }).click();
  const s = sheet(h);
  await s.getByRole("button", { name: "Send", exact: true }).click();
  await s.getByText("Add the person who signs.").waitFor();
  await s.getByLabel("Signer 1 name").fill("Andrea");
  await s.getByLabel("Signer 1 email").fill("andrea at home");
  await s.getByRole("button", { name: "Send", exact: true }).click();
  await s.getByText("Andrea\u0027s email needs another look.").waitFor();
  await s.getByLabel("Signer 1 email").fill("");
  await s.getByLabel("Days the link lasts").fill("120");
  await s.getByRole("button", { name: "Send", exact: true }).click();
  await s.getByText("A link can last from 1 to 90 days.").waitFor();
  assert.deepEqual(await sent(h, "sign.send"), []);
  await h.close();
});

test("closing the sheet keeps what was typed, and a refusal keeps the same key for the next try", async () => {
  const h = await open("inv");
  const start = strip(h).getByRole("button", { name: "Send for signature" });
  await start.click();
  await sheet(h).getByLabel("Signer 1 name").fill("Refused Person");
  await h.page.keyboard.press("Escape");
  await sheet(h).waitFor({ state: "detached" });
  await start.click();
  assert.equal(await sheet(h).getByLabel("Signer 1 name").inputValue(), "Refused Person");
  await sheet(h).getByRole("button", { name: "Send", exact: true }).click();
  await sheet(h).getByText("This file is closed to you.").waitFor();
  await sheet(h).getByRole("button", { name: "Send", exact: true }).click();
  await h.page.waitForFunction(() => (window as unknown as { __signTries?: number }).__signTries === 2);
  const keys = (await sent(h, "sign.send")).map((x) => x["idempotencyKey"]);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  await h.close();
});

test("a copy without its letterhead goes out only when the person chooses it", async () => {
  const h = await open("inv");
  await strip(h).getByRole("button", { name: "Send for signature" }).click();
  const s = sheet(h);
  await s.getByLabel("Signer 1 name").fill("Plain Person");
  await s.getByRole("button", { name: "Send", exact: true }).click();
  await s.getByRole("button", { name: "Send this one anyway" }).click();
  await s.getByRole("heading", { name: "Sent" }).waitFor();
  assert.deepEqual((await sent(h, "sign.send")).map((x) => x["plainOk"] === true), [false, true]);
  await h.close();
});

test("a Space that cannot email gives every link to copy, also of the one who signs later", async () => {
  const h = await open("inv");
  await strip(h).getByRole("button", { name: "Send for signature" }).click();
  const s = sheet(h);
  await s.getByLabel("Signer 1 name").fill("Andrea Nomail");
  await s.getByRole("button", { name: "Add a signer" }).click();
  await s.getByLabel("Signer 2 name").fill("Ilian Ibarra");
  await s.getByRole("button", { name: "Send", exact: true }).click();
  await s.getByRole("heading", { name: "Sent" }).waitFor();
  assert.equal(await s.getByRole("button", { name: /Copy .*link/ }).count(), 2);
  assert.match(await s.innerText(), /Signs after Andrea/);
  assert.doesNotMatch(await s.innerText(), /Gets the link when/);
  await h.close();
});
