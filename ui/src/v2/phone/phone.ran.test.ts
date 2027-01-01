// What an agent did under your rule, in a chat on the phone: who did it, and one press that makes it ask again.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { msgOf } from "./live.ts";

after(closeBrowser);

test("the line names the agent, and Ask me again takes the rule away and says so", async () => {
  const s = await openSurface("phone", { view: "thread", id: "calls:bounce", size: { width: 390, height: 844 } });
  const page = s.page as unknown as Page;
  const line = page.locator(".nt", { hasText: "under your rule" });
  await line.waitFor();
  assert.match(await line.innerText(), /^Mira sent a message to dana@tidewater\.example, under your rule\.\s*Ask me again$/);
  await line.getByRole("button", { name: "Ask me again" }).click();
  await page.getByText("under your rule. Asks you again now.").waitFor();
  assert.equal(await line.getByRole("button").count(), 0);
  await page.close();
});

test("the phone keeps the rule and the agent of a line it gets from the chat", () => {
  const ran = { rule: "grt_1", by: "agt_rook", state: "on" as const };
  assert.deepEqual(msgOf({ k: "line", id: "ran:1", day: "", at: "", ts: 5, text: "sent a message", ran }), { k: "note", t: "sent a message", id: "ran:1", ran, ts: 5 });
});
