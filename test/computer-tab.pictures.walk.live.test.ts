// Pictures of the Computer tab as built, from the real app (b-pc, 14 Nov 2026): the pane, the browser full screen (watching, in control, starting), the terminal full screen, an asleep browser, at 1440 wide and
// at phone width, light and dark. They are looked at beside the prototype's pictures (team/v1/prototypes/shots-pc-13nov). Needs the production web export (VYRE_APP_DIST) and Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { shoot, SIZES } from "./support/mail-browser.ts";
import { world } from "./support/computer-tab-world.ts";

// taking the keyboard is OFF by default in the product (rc.28); this walk is about it, so it is turned on
process.env["VYRE_TERMINAL_TAKEOVER"] = "1";

const DIR = "shots-evidence/b-pc";
const ROW = '[data-testid^="row-session-"]';
const WIDE = { width: 1440, height: 900 };

test("pictures of every state built", { timeout: 420_000 }, async (t) => {
  const k = await world(t, { tmux: true });
  if (!k) return;
  const page = k.me.page;
  try {
    await page.setViewportSize(WIDE);
    await k.computerTab();
    await page.locator(ROW).first().waitFor({ timeout: 20_000 });
    await page.getByTestId("browser-picture").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await shoot(page, DIR, "a-pane-lived-in");
    // the browser full screen: watching, in control
    await page.getByTestId("browser-picture").click();
    await page.getByTestId("desk").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(800);
    await shoot(page, DIR, "b-browser-watching");
    await page.getByTestId("browser-take").click();
    await page.getByTestId("browser-give").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await shoot(page, DIR, "c-browser-in-control");
    await page.getByTestId("browser-give").click();
    await page.getByTestId("browser-take").waitFor({ timeout: 20_000 });
    await page.getByTestId("desk-close").click();
    // two more terminals, the agent's own and a helper's, so the rail and the groups show
    await k.w.owner.ok("terminal.open", {
      host: "agent_computer",
      agentId: k.agentId,
      name: "build",
      idempotencyKey: "pic-build",
    });
    await k.w.owner.ok("terminal.open", {
      host: "agent_computer",
      agentId: k.agentId,
      name: "lint",
      idempotencyKey: "pic-lint",
    });
    await page.getByTestId("row-session-build").waitFor({ timeout: 15_000 });
    // the agent's own terminal is there by itself, the first group, and shows live while its commands run (the command is run as the owner on the agent's own terminal: the tab its commands land in)
    await page.getByTestId("row-session-agent").waitFor({ timeout: 15_000 });
    const own = (
      (await k.w.owner.ok("terminal.list", { host: "agent_computer" })) as {
        terminals: Array<{ terminalId: string; name: string; agentId?: string }>;
      }
    ).terminals.find((x) => x.agentId === k.agentId && x.name === "agent");
    void k.w.owner.call("terminal.run", {
      terminalId: own?.terminalId,
      command: "echo running tests; sleep 25",
      idempotencyKey: "pic-run",
      timeoutSec: 60,
    });
    // the row says Running by its dot, not a word
    await page.getByTestId("row-session-agent").locator('[data-testid="dot-run"]').waitFor({ timeout: 15_000 });
    await shoot(page, DIR, "a2-pane-agent-terminal-and-yours");
    // the terminal full screen: watching, a real prompt, then holding with a command and its answer
    await page.getByTestId("row-session-build").click();
    await page.getByTestId("terminal-popup").waitFor({ timeout: 20_000 });
    await page.getByTestId("terminal-take").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await shoot(page, DIR, "d-terminal-watching");
    await page.getByTestId("terminal-take").click();
    await page.getByTestId("terminal-give").waitFor({ timeout: 10_000 });
    await page.keyboard.type("whoami");
    await page.keyboard.press("Enter");
    await page.keyboard.type("git --version");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    await shoot(page, DIR, "d2-terminal-you-hold");
    // the screen scrolled to its end starts on a whole row, and its last row is whole (1 Dec 2026: the first line was cut through at the top edge)
    await page.keyboard.type("seq 1 200");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
    const rows = await page.getByTestId("terminal-screen").evaluate((e) => {
      const row = e.querySelector(".xterm-rows > div") as HTMLElement | null;
      const h = row ? row.getBoundingClientRect().height : parseFloat(getComputedStyle(e).lineHeight);
      const cs = getComputedStyle(e);
      const max = e.scrollHeight - e.clientHeight;
      return {
        h,
        over: max > 1,
        intoRow: (((e.scrollTop - parseFloat(cs.paddingTop)) % h) + h) % h,
        top: e.scrollTop,
        max,
      };
    });
    console.log(`TERMINAL SNAP ${JSON.stringify(rows)}`);
    if (rows.over)
      assert.ok(
        rows.intoRow < 1.5 || rows.h - rows.intoRow < 1.5,
        `the first visible row is whole when scrolled to the end: ${JSON.stringify(rows)}`,
      );
    await shoot(page, DIR, "d2b-terminal-long-output");
    // a terminal that ended: exit the shell; the bar says so with one action
    await page.keyboard.type("exit");
    await page.keyboard.press("Enter");
    await page.getByTestId("terminal-newtab").waitFor({ timeout: 20_000 });
    await shoot(page, DIR, "d3-terminal-ended");
    // the connection is down: the last lines stay and the bar says Reconnecting
    await page.context().setOffline(true);
    await page.getByTestId("terminal-popup-bar").getByText("Reconnecting").waitFor({ timeout: 20_000 });
    await shoot(page, DIR, "d4-terminal-reconnecting");
    await page.context().setOffline(false);
    await page.getByTestId("terminal-popup-close").click();
    await page.getByTestId("terminal-popup").waitFor({ state: "detached", timeout: 10_000 });
    // a sleeping browser: the pane, then the sheet starting
    const row = k.browserd.rows.get(k.agentId)!;
    k.browserd.rows.set(k.agentId, { ...row, running: false });
    await page.getByText("Asleep", { exact: false }).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
    await shoot(page, DIR, "e-pane-browser-asleep");
    await page.getByTestId("browser-picture").click();
    await page.getByTestId("desk").waitFor({ timeout: 10_000 });
    await shoot(page, DIR, "f-browser-starting");
    await page.getByTestId("desk-close").click();
    // phone width: the chat, then its pane's Computer tab, then both sheets
    await page.setViewportSize(SIZES.phone);
    await page.waitForTimeout(800);
    await page
      .getByTestId("pane-button")
      .click()
      .catch(() => undefined);
    await page
      .getByTestId("tab-computer")
      .click({ timeout: 15_000 })
      .catch(() => undefined);
    await page.getByTestId("browser-picture").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    await shoot(page, DIR, "g-phone-pane");
    await page.getByTestId("browser-picture").click();
    await page.getByTestId("desk").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await shoot(page, DIR, "h-phone-browser");
    await page.getByTestId("desk-close").click();
    await page.locator(ROW).first().click();
    await page.getByTestId("terminal-popup").waitFor({ timeout: 20_000 });
    await page.getByTestId("terminal-screen").first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await shoot(page, DIR, "i-phone-terminal");
    await k.guard.check("pictures");
  } finally {
    await k.close();
  }
});
