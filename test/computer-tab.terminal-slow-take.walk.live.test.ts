// Take over pressed with the mouse on a slow connection: what is typed before the server answers still arrives, all of it. A command with its front cut off is a different command (examiner, 24 Dec 2026).
// Needs the production web export (VYRE_APP_DIST), tmux and Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./support/computer-tab-world.ts";

// taking the keyboard is OFF by default in the product (rc.28); this walk is about it, so it is turned on
process.env["VYRE_TERMINAL_TAKEOVER"] = "1";

const ROW = '[data-testid^="row-session-"]';

test("Take over by mouse, typing before the answer: every letter arrives", { timeout: 240_000 }, async (t) => {
  const k = await world(t, { tmux: true });
  if (!k) return;
  const page = k.me.page;
  try {
    let slowed = 0;
    await page.route("**/*", async (route) => {
      const q = route.request();
      if (!/terminal\/take_over/.test(q.url())) return route.fallback();
      slowed++;
      await new Promise((r) => setTimeout(r, 1500));
      await route.fallback();
    });
    await k.computerTab();
    await page.locator(ROW).first().click();
    await page.getByTestId("terminal-take").click({ timeout: 20_000 });
    await page.keyboard.type("echo from-the-first-letter", { delay: 20 });
    await page.keyboard.press("Enter");
    assert.equal(slowed, 1, "the answer was held back");
    await page
      .waitForFunction(
        () =>
          /\nfrom-the-first-letter/.test(
            (document.querySelector("[data-testid=terminal-screen]") as HTMLElement | null)?.innerText ?? "",
          ),
        undefined,
        { timeout: 15_000 },
      )
      .catch(async (e: unknown) => {
        throw new Error(
          `${String(e).slice(0, 80)} | screen: ${JSON.stringify(await page.getByTestId("terminal-screen").innerText())}`,
        );
      });
  } finally {
    await k.close?.();
  }
});
