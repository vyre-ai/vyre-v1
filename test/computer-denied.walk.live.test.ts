// A person without access to an agent's computer (owner, 1 Dec 2026, #934): a new Space member opened Drafting Agent's computer, an agent another member made and did not share with them. The Space answered
// computers.browser.stream with permission.no_grant, and the desk said "The browser could not start" with Try again. This walks it in the real app: the refusal is the real one from the Space, and what the
// person reads is that they cannot open the computer, who can share it, and no Try again. Needs the production web export (VYRE_APP_DIST) and Chromium; without them it skips and says why.
import test from "node:test";
import assert from "node:assert/strict";
import { open, seat, shoot } from "./support/mail-browser.ts";
import { world } from "./support/computer-tab-world.ts";

const DIR = "shots-evidence/computer-denied";

test(
  "a person who may not open an agent's computer reads that they cannot, with no Try again and no start failure",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t);
    if (!k) return;
    try {
      const bea = await k.s.world.join("bea");
      const probe = await bea.call("computers.browser.stream", { agentId: k.agentId });
      const beaSeat = await seat(k.s, bea, "Bea");
      const page = beaSeat.page;
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(beaSeat, k.s, `/chat#screen=chats.agent-page&agentId=${k.agentId}&tab=computer`);
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("browser-not-started").waitFor({ timeout: 30_000 });
      // the desk asks once, is refused for access, and stops: no repeated tries
      await page.waitForTimeout(3000);
      const state = (await page.getByTestId("browser-not-started").innerText()).replace(/\s+/g, " ");
      await shoot(page, DIR, "denied");
      assert.match(state, /You can't open Desk's computer/);
      assert.match(state, /shared with|Ask whoever manages it/);
      assert.doesNotMatch(state, /could not start|Try again/i);
      assert.equal(await page.getByTestId("browser-retry").count(), 0, "no Try again button");
      assert.equal(await page.getByTestId("browser-setup").count(), 0, "and no setup button");
      assert.equal(probe.status, 403, "the Space's refusal is the real permission.no_grant");
      assert.equal(probe.data.error.code, "permission.no_grant");
    } finally {
      await k.close();
    }
  },
);
