// Mark reviewed counts for the text on the screen. When newer text comes in just before the press, the viewer shows it and the file keeps waiting.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "./viewers-harness.test.ts";

test("Mark reviewed on text that changed meanwhile: the new text is shown, the file still waits, the next press reviews it", async (t) => {
  const s = await session(t);
  if (!s) return;
  const { page } = s;
  const state = async (fileId: string): Promise<string> => (await s.call("files.marks.list", { fileId })).state as string;
  const waiting = async (name: string, mime: string): Promise<string> => {
    const fileId = (await s.make(name, Buffer.from("Client Elena Rivera slipped."), mime)).file.fileId as string;
    await s.call("files.agent_access.set", { target: { type: "file", id: fileId }, value: "redact" });
    await s.call("files.marks.add", { target: { type: "file", id: fileId }, kind: "redact", shape: "span", text: "Elena Rivera" });
    return fileId;
  };
  try {
    const fileId = await waiting("intake.txt", "text/plain");
    await s.open("intake.txt");
    await page.getByTestId("rx-mark-reviewed").waitFor({ timeout: 30_000 });
    // somebody saves newer text between the look and the press
    let raced = false;
    await page.route(/\/v1\/files\/review$/, async (r) => {
      if (!raced) {
        raced = true;
        await s.call("files.write", { fileId, content: { text: "Client Elena Rivera slipped. Witness Dana Wolfe." }, idempotencyKey: "race" });
      }
      await r.continue();
    });
    await page.getByTestId("rx-mark-reviewed").click();
    await page.getByText(/This file changed while you looked at it/).waitFor({ timeout: 15_000 });
    await page.getByText(/Witness Dana Wolfe/).first().waitFor({ timeout: 15_000 });
    await s.shot("review-changed");
    assert.equal(await state(fileId), "needs_review");
    await page.getByTestId("rx-mark-reviewed").click();
    await page.getByTestId("rx-mark-reviewed").waitFor({ state: "detached", timeout: 15_000 });
    assert.equal(await state(fileId), "reviewed");

    // changed while another tab was in front: coming back shows the new text, never the old one with the new version's number
    await page.getByText("New chat", { exact: true }).first().click();
    await page.getByTestId("file-viewer").waitFor({ state: "hidden", timeout: 15_000 });
    await s.call("files.write", { fileId, content: { text: "Client Elena Rivera slipped. Witness Omar Haddad." }, idempotencyKey: "away" });
    await page.getByText("intake.txt", { exact: true }).first().click();
    await page.getByText(/Witness Omar Haddad/).first().waitFor({ timeout: 15_000 });
    assert.equal(await page.getByText(/Witness Dana Wolfe/).count(), 0);
    assert.deepEqual(s.errors, []);
  } catch (e) {
    await s.shot("review-failed");
    throw e;
  } finally {
    await s.close();
  }
});
