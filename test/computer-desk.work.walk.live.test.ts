// The agent at work on its desk, walked in the real app: its send waits while a person holds the keyboard, and the list of what it did. The second half of computer-desk.walk.live.test.ts, in a file of its own
// because the five walks together take longer than the 120 seconds one test file gets. Pictures under shots-evidence/computer-desk. Needs the production web export (VYRE_APP_DIST) and Chromium.
import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { shoot } from "./support/mail-browser.ts";
import { world } from "./support/computer-tab-world.ts";

const DIR = "shots-evidence/computer-desk";

test(
  "the send gate while a person holds the keyboard: the agent's send waits for the person and shows Allow on the desk, the person's own send goes straight through",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t, { model: true });
    if (!k) return;
    try {
      const page = k.me.page;
      const held = async (): Promise<Array<{ id: string; capName: string }>> =>
        (
          (
            (await k.w.owner.ok("gate.holds.list", { states: ["held"] })) as {
              holds?: Array<{ id: string; capName: string }>;
            }
          ).holds ?? []
        ).filter((h) => h.capName === "computers.chrome.send");
      await k.w.owner.ok("threads.set_mode", { threadId: k.threadId, mode: "auto" });
      await k.computerTab();
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("desk-live").waitFor({ timeout: 15_000 });
      // the person takes the keyboard
      await page.getByTestId("browser-take").click();
      await page.getByTestId("browser-give").waitFor({ timeout: 15_000 });
      // the agent tries to send: it waits, it does not go through
      await k.w.owner.ok("chat.post", {
        threadId: k.threadId,
        body: `TOOL chrome_send ${JSON.stringify({ heldId: "h-agent-1" })}`,
        mentions: [{ kind: "agent", id: k.agentId }],
      });
      const start = Date.now();
      while ((await held()).length === 0) {
        if (Date.now() - start > 40_000) {
          const msgs = JSON.stringify(
            await k.w.owner.ok("chat.messages.list", { threadId: k.threadId }).catch((e: unknown) => String(e)),
          ).slice(-1500);
          throw new Error(`the agent's send never reached the Gate: ${msgs}`);
        }
        await page.waitForTimeout(500);
      }
      assert.equal((await held()).length, 1, "one send waits");
      // the desk offers the person Allow, and the person still holds the keyboard
      await page.getByTestId("browser-allow").waitFor({ timeout: 30_000 });
      await shoot(page, DIR, "send-waits");
      // the person's own send is not held: it goes to the handler at once (which answers for a held item that does not exist), and no second hold appears
      const own = await k.w.owner.call("computers.chrome.send", { agentId: k.agentId, heldId: "h-own-1" });
      assert.notEqual(own.status, 202, `the person's own send is not held: ${JSON.stringify(own.data).slice(0, 200)}`);
      assert.equal((await held()).length, 1, "the person's send made no hold");
      // Allow while the person still holds the keyboard: the send cannot run under their hands, so it keeps waiting and the desk says so in plain words
      await page.getByTestId("browser-allow").click();
      await page
        .getByText(/controls/i)
        .first()
        .waitFor({ timeout: 15_000 });
      assert.equal((await held()).length, 1, "the send still waits while the person holds the keyboard");
      await shoot(page, DIR, "send-waits-for-you");
      // the person gives the keyboard back: now Allow sends it and the hold is decided
      await page.getByTestId("browser-give").click();
      await page.getByTestId("browser-take").waitFor({ timeout: 15_000 });
      await page.getByTestId("browser-allow").click();
      const t0 = Date.now();
      while ((await held()).length > 0) {
        if (Date.now() - t0 > 30_000) {
          await shoot(page, DIR, "send-after-allow");
          throw new Error("the hold was not decided after Allow with the keyboard given back");
        }
        await page.waitForTimeout(500);
      }
      // no crash guard here: the model stand-in answers with its own prompt, which names the agent by id (not the product)
    } finally {
      await k.close();
    }
  },
);

test(
  "the desk's step list: what the agent did, in the skin's own list rows, at wide and phone width",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t, { model: true });
    if (!k) return;
    try {
      const page = k.me.page;
      await page.setViewportSize({ width: 1440, height: 900 });
      await k.w.owner.ok("threads.set_mode", { threadId: k.threadId, mode: "auto" });
      // the agent works in its browser: three steps, each kept with a caption (and a picture)
      // one message, three tool lines: the agent takes them in ONE turn, as a model takes several tool calls in a turn
      await k.w.owner.ok("chat.post", {
        threadId: k.threadId,
        body: [
          `TOOL chrome_open ${JSON.stringify({ url: "https://www.harborquotes.com/pricing" })}`,
          `TOOL chrome_snapshot ${JSON.stringify({ tabId: "t1" })}`,
          `TOOL chrome_click ${JSON.stringify({ tabId: "t1", ref: "e1" })}`,
        ].join("\n"),
        mentions: [{ kind: "agent", id: k.agentId }],
      });
      // at least two steps, no fallback: a list of one row does not show the list
      const start = Date.now();
      for (;;) {
        const r = (await k.w.owner.ok("computers.browser.timeline", { agentId: k.agentId })) as { steps?: unknown[] };
        if ((r.steps ?? []).length >= 2) break;
        if (Date.now() - start > 90_000)
          throw new Error(`the agent's steps never reached the timeline (${(r.steps ?? []).length})`);
        await page.waitForTimeout(1_000);
      }
      await k.computerTab();
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("desk-live").waitFor({ timeout: 15_000 });
      await page.getByTestId("step-ring-button").click();
      await page.locator('[data-testid^="row-step-"]').first().waitFor({ timeout: 15_000 });
      assert.ok((await page.locator('[data-testid^="row-step-"]').count()) >= 2, "the steps are listed");
      await shoot(page, DIR, "steps");
      // phone width: the same list
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(500);
      // the phone layout is a fresh mount of the desk: the list is opened again with the same button
      if ((await page.locator('[data-testid^="row-step-"]').count()) === 0)
        await page.getByTestId("step-ring-button").click();
      await page.locator('[data-testid^="row-step-"]').first().waitFor({ timeout: 15_000 });
      assert.ok((await page.locator('[data-testid^="row-step-"]').count()) >= 2, "the steps are listed at phone width");
      const files = await shoot(page, DIR, "steps-phone");
      for (const f of files) fs.renameSync(f, f.replace("-desktop.png", "-phone.png"));
    } finally {
      await k.close();
    }
  },
);
