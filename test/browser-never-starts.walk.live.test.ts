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
      // the picture opens the browser when there is one; with none, the section itself must say why (and what to do)
      if ((await page.getByTestId("browser-picture").count()) === 0) {
        const section = (await page.getByTestId("work-list").innerText()).replace(/\s+/g, " ");
        if (!LOOK)
          assert.match(
            section,
            /Docker|can.?t run a browser|nowhere to run/i,
            `the Browser section says why: ${section}`,
          );
        return;
      }
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("desk").waitFor({ timeout: 10_000 });
      const seen = await watchBar(k, "A");
      if (!LOOK) {
        const late = seen.slice(2).join(" | ");
        assert.ok(
          !/Almost ready|Making the computer|Opening the browser/.test(late),
          `still starting after 25 s: ${late}`,
        );
        assert.match(late, /Docker|can.?t run a browser|nowhere to run/i, `says why: ${late}`);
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
  "C: a Personal Space on a computer whose Docker is not running: the bar names this computer and says to start Docker",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t, { kind: "personal" });
    if (!k) return;
    const page = k.me.page;
    try {
      await page.setViewportSize(WIDE);
      const row = k.browserd.rows.get(k.agentId)!;
      row.running = false;
      k.browserd.sb.stream = async () => {
        throw new ToolError(
          "unavailable",
          "The Space browser could not look at its container. It will be tried again on the next call.",
        );
      };
      await k.computerTab();
      await page.getByTestId("browser-picture").waitFor({ timeout: 20_000 });
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("desk").waitFor({ timeout: 10_000 });
      const seen = await watchBar(k, "C");
      if (!LOOK) {
        const late = seen.slice(1).join(" | ");
        assert.ok(!/Almost ready/.test(late), `not almost ready: ${late}`);
        assert.match(late, /Docker may not be running on this computer/i, `names this computer: ${late}`);
      }
    } finally {
      await k.close();
    }
  },
);
