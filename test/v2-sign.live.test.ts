// Signing from the 2.0 file page on a real company, in a real browser: a PDF goes to two people one after another, the page follows who has signed without a reload, the signed copy opens, and a second
// request is reminded and cancelled. The company has no mailbox, so nothing is mailed and every link is there to copy. Needs VYRE_APP_DIST; without it the test says so and skips.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "../apps/app/tests/viewers-harness.test.ts";
import { samplePdf } from "../modules/esign/fixtures/pdf.ts";

const SIZES = [1440, 1000, 420];

test("send a PDF, see it signed, remind and cancel, all on the 2.0 file page", { timeout: 300_000 }, async (t) => {
  const s = await session(t);
  if (!s) return;
  const { page, web, ctx } = s;
  const visit = async (id: string): Promise<void> => void (await page.goto(`${web.origin}/v2/view?view=file&id=${id}`));
  const line = page.locator(".v2-sign.sgn-at");
  const sheet = page.getByRole("dialog");
  /** Pictures only when asked for: light and dark, at the three widths. */
  const shots = async (name: string): Promise<void> => {
    if (!process.env["VYRE_VIEWER_SHOTS"]) return;
    for (const w of SIZES) {
      await page.setViewportSize({ width: w, height: 900 });
      // a picture in the middle of a fade shows nothing true
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
      await s.shot(`${name}-${w}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const post = async (path: string, data: unknown): Promise<number> => (await ctx.request.post(`${web.origin}${path}`, { data })).status();
  const sign = (path: string, name: string): Promise<number> => post(`${path}sign`, { name, consent: true, signature: { kind: "typed", text: name } });
  const linkOf = async (name: string): Promise<string> => {
    const button = sheet.getByRole("button", { name: `Copy link for ${name}` });
    await button.click();
    await button.getByText("Copied").waitFor(); // on this button: the one pressed before may still say it
    return new URL(await page.evaluate(() => navigator.clipboard.readText())).pathname;
  };
  try {
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
    const make = async (name: string): Promise<string> => (await s.make(name, Buffer.from(await samplePdf(2, "Services agreement")), "application/pdf")).file.fileId as string;
    const first = await make("Services agreement.pdf");
    await visit(first);
    const start = line.getByRole("button", { name: "Send for signature" });
    await start.waitFor({ timeout: 30_000 });
    await shots("1-file");
    await start.click();
    await sheet.getByLabel("Signer 1 name").fill("Andrea Lindahl");
    await sheet.getByLabel("Signer 1 email").fill("andrea@lindahl.example");
    await sheet.getByRole("button", { name: "Add a signer" }).click();
    await sheet.getByLabel("Signer 2 name").fill("Ilian Ibarra");
    await sheet.getByLabel("Message").fill("Please sign by Friday.");
    await shots("2-form");
    await sheet.getByRole("button", { name: "Send", exact: true }).click();
    await sheet.getByRole("heading", { name: "Sent" }).waitFor();
    await shots("3-sent");
    const andrea = await linkOf("Andrea Lindahl");
    const ilian = await linkOf("Ilian Ibarra");
    assert.notEqual(andrea, ilian);
    await sheet.getByRole("button", { name: "Done" }).click();
    await line.getByText("Waiting for Andrea").waitFor();
    await shots("4-waiting");

    // Andrea signs on her own page; the open file page says so without a reload
    assert.equal(await post(`${andrea}view`, {}), 200);
    assert.equal(await sign(andrea, "Andrea Lindahl"), 200);
    await line.getByText("Waiting for Ilian").waitFor({ timeout: 20_000 });
    assert.equal(await post(`${ilian}view`, {}), 200);
    assert.equal(await sign(ilian, "Ilian Ibarra"), 200);
    await line.getByText(/^Signed on /).waitFor({ timeout: 20_000 });
    await shots("5-signed");
    const signed = (await s.call("esign.list", { fileId: first })).envelopes[0].signedFileId as string;
    await line.getByRole("button", { name: "Open signed copy" }).click();
    await page.waitForURL((u) => u.href.includes(signed));

    // the second: a reminder kills the old link, a cancel kills the new one, and the page says both
    const second = await make("Addendum.pdf");
    await visit(second);
    await start.click();
    await sheet.getByLabel("Signer 1 name").fill("Andrea Lindahl");
    await sheet.getByRole("button", { name: "Send", exact: true }).click();
    const old = await linkOf("Andrea Lindahl");
    await sheet.getByRole("button", { name: "Done" }).click();
    await line.getByRole("button", { name: "Remind" }).click();
    await sheet.getByText("The old link no longer works.").waitFor();
    await shots("6-reminded");
    const fresh = await linkOf("Andrea Lindahl");
    assert.equal(await post(`${old}view`, {}), 404);
    assert.equal(await post(`${fresh}view`, {}), 200);
    await sheet.getByRole("button", { name: "Done" }).click();
    await line.getByRole("button", { name: "Cancel", exact: true }).click();
    await shots("7-asks");
    await line.getByRole("button", { name: "Cancel the request" }).click();
    await line.getByText("Cancelled").waitFor();
    assert.equal(await post(`${fresh}view`, {}), 404);
    // a reload tells the same
    await visit(second);
    await line.getByText("Cancelled").waitFor();
    await line.getByRole("button", { name: "Send again" }).click();
    assert.equal(await sheet.getByLabel("Signer 1 name").inputValue(), "Andrea Lindahl");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${web.origin}/v2/view?view=file&id=${second}&theme=dark`);
    await line.getByRole("button", { name: "Send again" }).click();
    await shots("8-dark-form");
    await sheet.getByLabel("Signer 1 name").fill("Andrea Lindahl");
    await sheet.getByRole("button", { name: "Send", exact: true }).click();
    await sheet.getByRole("heading", { name: "Sent" }).waitFor();
    await shots("9-dark-sent");
    assert.deepEqual(s.errors, []);
  } catch (e) {
    await s.shot("failed");
    throw e;
  } finally {
    await s.close();
  }
});

test("a contact's page lists its files, and a PDF there is sent and followed until it is signed", { timeout: 300_000 }, async (t) => {
  const s = await session(t);
  if (!s) return;
  const { page, web, ctx } = s;
  const files = page.locator(".rw-files");
  const file = (name: string): ReturnType<typeof page.locator> => files.locator(".rw-file").filter({ hasText: name });
  const shots = async (name: string): Promise<void> => {
    if (!process.env["VYRE_VIEWER_SHOTS"]) return;
    for (const w of SIZES) {
      await page.setViewportSize({ width: w, height: 900 });
      await files.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
      await s.shot(`${name}-${w}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  try {
    const recordId = (await s.call("records.create", { type: "contact", fields: { name: "Andrea Lindahl" }, idempotencyKey: "row-c" })).record.id as string;
    const url = `${web.origin}/v2/data?view=row&id=contact~${recordId}`;
    await page.goto(url);
    await files.getByText("No files yet.").waitFor({ timeout: 30_000 });
    // looking at the page made no folder
    assert.equal((await s.call("projects.files_folder", { type: "contact", recordId, create: false })).folderId, null);
    await shots("r1-empty");

    const { folderId } = await s.call("projects.files_folder", { type: "contact", recordId, idempotencyKey: "row-f" });
    const pdf = Buffer.from(await samplePdf(2, "Offer")).toString("base64");
    const offer = (await s.call("files.create", { folderId, name: "Offer.pdf", content: { base64: pdf }, mime: "application/pdf", idempotencyKey: "row-1" })).file.fileId as string;
    await s.call("files.create", { folderId, name: "Seats.txt", content: { text: "12" }, idempotencyKey: "row-2" });
    await page.goto(url);
    await file("Seats.txt").waitFor({ timeout: 30_000 });
    assert.equal(await file("Seats.txt").getByRole("button").count(), 1);
    await file("Offer.pdf").getByRole("button", { name: "Send for signature" }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByLabel("Signer 1 name").fill("Andrea Lindahl");
    await shots("r2-form");
    await sheet.getByRole("button", { name: "Send", exact: true }).click();
    await sheet.getByRole("heading", { name: "Sent" }).waitFor();
    await sheet.getByRole("button", { name: "Done" }).click();
    await file("Offer.pdf").getByText("Waiting for Andrea").waitFor();
    await shots("r3-waiting");

    // the request is tied to the contact, and its page follows the signature without a reload
    const envelopes = (await s.call("esign.list", { recordId })).envelopes as { fileId: string; signedFileId?: string }[];
    assert.deepEqual(envelopes.map((e) => e.fileId), [offer]);
    await file("Offer.pdf").getByRole("button", { name: "Remind" }).click();
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
    const copy = sheet.getByRole("button", { name: "Copy link for Andrea Lindahl" });
    await copy.click();
    await copy.getByText("Copied").waitFor();
    const path = new URL(await page.evaluate(() => navigator.clipboard.readText())).pathname;
    await sheet.getByRole("button", { name: "Done" }).click();
    const signed = await ctx.request.post(`${web.origin}${path}sign`, { data: { name: "Andrea Lindahl", consent: true, signature: { kind: "typed", text: "Andrea Lindahl" } } });
    assert.equal(signed.status(), 200);
    await file("Offer.pdf").getByText(/^Signed on /).waitFor({ timeout: 20_000 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${url}&theme=dark`);
    await file("Offer.pdf").getByText(/^Signed on /).waitFor({ timeout: 30_000 });
    await shots("r4-dark-signed");
    assert.deepEqual(s.errors, []);
  } catch (e) {
    await s.shot("row-failed");
    throw e;
  } finally {
    await s.close();
  }
});
