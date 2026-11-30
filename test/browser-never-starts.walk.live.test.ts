// The agent's browser that never starts (owner, 30 Nov 2026: "Starting the browser, Almost ready" with skeleton bars for hours on his Mac with no Docker, and a Space server whose browser container had
// exited two weeks before). Two cases walked in the real app: (A) the Space has no browser to run (no Docker, the engine unreachable), (B) the browser container exited and does not come back (its start fails).
// For each, the browser is opened from the Computer tab and the bar is read and pictured at 3, 12, 25 and 40 seconds. What must hold (rc.45): the bar never says "Almost ready" for longer than about 20 seconds
// and says the real reason in plain words with a way on. Needs the production web export (VYRE_APP_DIST) and Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { shoot } from "./support/mail-browser.ts";
import { world } from "./support/computer-tab-world.ts";
import { bindSpaceBrowser } from "../modules/computers/sbrowser/port.ts";
import { ToolError } from "../modules/computers/handlers/tools/common.ts";

const DIR = "shots-evidence/browser-never-starts";
const WIDE = { width: 1440, height: 900 };
const LOOK = process.env["VYRE_NEVER_LOOK"] === "1"; // only look and print: what the build under test shows

async function watchBar(k: NonNullable<Awaited<ReturnType<typeof world>>>, name: string): Promise<string[]> {
  const page = k.me.page;
  const seen: string[] = [];
  const t0 = Date.now();
  for (const at of [3, 12, 25, 40]) {
    await page.waitForTimeout(Math.max(0, at * 1000 - (Date.now() - t0)));
    const bar = await page
      .getByTestId("browser-not-started")
      .or(page.getByTestId("desk-bar"))
      .first()
      .innerText()
      .catch(() => "(no bar)");
    const line = bar.replace(/\s+/g, " ").trim();
    seen.push(`${at}s: ${line}`);
    console.log(`NEVER-STARTS ${name} ${at}s: ${line}`);
    await shoot(page, DIR, `${name}-${at}s`);
  }
  return seen;
}

test(
  "A: the Space has no browser to run (no Docker): the bar says so, with a way on",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t);
    if (!k) return;
    const page = k.me.page;
    try {
      await page.setViewportSize(WIDE);
      // no Docker: the host has no browser to bind and the Space's browser calls are refused
      bindSpaceBrowser(null);
      await k.computerTab();
      await page.getByTestId("browser-head").waitFor({ timeout: 20_000 });
      await page.waitForTimeout(4000);
      await shoot(page, DIR, "A-pane");
      console.log(
        `NEVER-STARTS A pane: ${(
          await page
            .getByTestId("work-list")
            .innerText()
            .catch(() => "")
        )
          .replace(/\s+/g, " ")
          .slice(0, 400)}`,
      );
      // with no browser to run the section itself is the centred state, the same look as the desk's, with one button to add a computer
      await page.getByTestId("browser-not-started").waitFor({ timeout: 20_000 });
      const section = (await page.getByTestId("browser-not-started").innerText()).replace(/\s+/g, " ");
      console.log(`NEVER-STARTS A section: ${section}`);
      await shoot(page, DIR, "A-centred");
      if (!LOOK) {
        assert.match(section, /nowhere to run a browser yet/i, section);
        assert.equal(await page.getByTestId("browser-setup").count(), 1, "one button: add a computer");
        assert.equal(await page.getByTestId("browser-retry").count(), 0);
      }
    } finally {
      await k.close();
    }
  },
);

test(
  "B: the browser's container exited and does not start again: the bar says it stopped, with Try again",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t);
    if (!k) return;
    const page = k.me.page;
    try {
      await page.setViewportSize(WIDE);
      // asleep, and every start fails the way an exited container that cannot be started again does
      const row = k.browserd.rows.get(k.agentId)!;
      row.running = false;
      k.browserd.sb.stream = async () => {
        throw new ToolError(
          "unavailable",
          "The Space browser could not make its container. It will be tried again on the next call.",
        );
      };
      await k.computerTab();
      await page.getByTestId("browser-picture").waitFor({ timeout: 20_000 });
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("desk").waitFor({ timeout: 10_000 });
      const seen = await watchBar(k, "B");
      if (!LOOK) {
        const late = seen.slice(2).join(" | ");
        assert.ok(
          !/Almost ready|Making the computer|Opening the browser/.test(late),
          `still starting after 25 s: ${late}`,
        );
        assert.match(late, /stopped|could not|did not start/i, `says what happened: ${late}`);
        assert.equal(await page.getByTestId("browser-retry").count(), 1, "one Try again, in the centred state");
        assert.equal(await page.getByTestId("desk-bar").count(), 0, "no footer bar over it");
        assert.equal(await page.getByTestId("browser-not-started").count(), 1, "the centred state");
      }
    } finally {
      await k.close();
    }
  },
);

test(
  "D: a person who may not open the agent's computer is told so: no Try again, no repeated tries (#934)",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t);
    if (!k) return;
    const page = k.me.page;
    try {
      await page.setViewportSize(WIDE);
      let asked = 0;
      // the Space refuses the live view for access, as it does for an admin who was not given this agent (permission.no_grant)
      await page.route("**/v1/computers/browser/stream", (route) => {
        asked++;
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "permission.no_grant", message: "You cannot watch this agent's browser.", traceId: "t" },
          }),
        });
      });
      const row = k.browserd.rows.get(k.agentId)!;
      row.running = false;
      await k.computerTab();
      await page.getByTestId("browser-picture").waitFor({ timeout: 20_000 });
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("desk").waitFor({ timeout: 10_000 });
      await page.getByTestId("browser-not-started").waitFor({ timeout: 20_000 });
      await page.waitForTimeout(3000);
      const state = (await page.getByTestId("browser-not-started").innerText()).replace(/\s+/g, " ");
      console.log(`NEVER-STARTS D: ${state} (asked ${asked})`);
      await shoot(page, DIR, "D-denied");
      if (!LOOK) {
        assert.match(state, /You can't open .+'s computer/, state);
        assert.match(state, /shared with/);
        assert.ok(!/could not start|Try again/i.test(state), state);
        assert.equal(await page.getByTestId("browser-retry").count(), 0, "no Try again");
        assert.equal(await page.getByTestId("browser-setup").count(), 0, "no button");
        assert.equal(await page.getByTestId("desk-bar").count(), 0, "no footer bar over it");
        assert.equal(asked, 1, `one ask, none repeated (asked ${asked})`);
      }
    } finally {
      await k.close();
    }
  },
);
