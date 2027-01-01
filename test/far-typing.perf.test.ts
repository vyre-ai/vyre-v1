// TYPING IN A TERMINAL, FAR FROM THE SERVER (ticket 611). Every question to the server takes 250 ms longer. A person takes over the agent terminal and types: once the server has
// shown them one letter on the line, the next letters are on screen at once, long before the server can have answered. Needs the production web export, tmux and Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./support/computer-tab-world.ts";

// taking the keyboard is off by default in the product; this check is about typing with it
process.env["VYRE_TERMINAL_TAKEOVER"] = "1";

const TRIP_MS = 250;
/** milliseconds from a key to the letter on screen, the middle one of several (a busy machine stalls one now and then). Under one trip, so letters that wait for the server turn this red. */
const LETTER_MS = 200;

test("far away: a typed letter is on screen at once in the terminal", { timeout: 240_000 }, async (t) => {
  const k = await world(t, { tmux: true });
  if (!k) return;
  const page = k.me.page;
  const screen = page.getByTestId("terminal-screen");
  try {
    await k.computerTab();
    await page.locator('[data-testid^="row-session-"]').first().click();
    await page.getByTestId("terminal-take").click({ timeout: 20_000 });
    await page.route("**/v1/**", async (route) => {
      await new Promise((r) => setTimeout(r, TRIP_MS));
      await route.fallback();
    });
    const shows = (s: string) =>
      page.waitForFunction(
        (want) => ((document.querySelector("[data-testid=terminal-screen]") as HTMLElement | null)?.innerText.replace(/\u00a0/g, " ").includes(want) ? performance.now() - ((window as { __key?: number }).__key ?? 0) : false),
        s,
        { timeout: 15_000, polling: "raf" },
      );
    // the take over is still on its way for the first letter, and nothing is guessed until the server has echoed one on the line: both wait for the server
    await page.keyboard.type("e");
    await shows("e");
    await page.keyboard.type("c");
    await shows("ec");
    await page.keyboard.type("ho far");
    await shows("echo far");
    // timed inside the page, from the key going down to the letter being drawn
    await page.evaluate("addEventListener('keydown', () => { window.__key = performance.now(); }, true)");
    const times: number[] = [];
    let line = "echo far";
    for (const letter of " again") {
      line += letter;
      await page.keyboard.type(letter);
      times.push(Math.round((await (await shows(line)).jsonValue()) as number));
    }
    console.log(`far-typing: key to letter ${times.join(", ")} ms, with ${TRIP_MS} ms added to each trip`);
    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/611-far-typing.png` });
    const middle = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
    assert.ok(middle < LETTER_MS, `a letter took ${middle} ms to show (all: ${times.join(", ")})`);
  } finally {
    await k.close?.();
  }
});
