// The next step on an error, pressed on a real server and page (ticket 736), on a computer and at phone width: a cut off answer, a failed save and a refused action.
// The refused action's answer is stood in at the browser (the server has no way to be made to fail on purpose); it is built by the server's own makeError. The other two are the server's own.
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newOwner } from "./walk-kit.ts";
import { makeError, httpOf } from "../host/src/routes/errors.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const cli = { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

for (const size of [{ width: 1440, height: 900 }, { width: 420, height: 900 }]) {
  test(`each error says its next step, at ${size.width} wide`, { timeout: 220_000 }, async (t) => {
    await newOwner(t, { size, cli }, async ({ page, origin, shot }) => {
      const w = size.width;
      const seen = (s: string) => page.locator(s).filter({ visible: true }).first();
      const words = (s: string | RegExp) => page.getByText(s).filter({ visible: true }).first();
      const both = async (name: string): Promise<void> => {
        await page.waitForTimeout(600);
        await shot(`step-${w}-${name}`);
        await page.emulateMedia({ colorScheme: "dark" });
        await shot(`step-${w}-${name}-dark`);
        await page.emulateMedia({ colorScheme: "light" });
      };
      const said = async (what: string): Promise<void> => t.diagnostic(`${w} ${what}: ${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 700)}`);
      const home = async (text: string): Promise<void> => {
        await page.goto(`${origin}/v2`);
        await seen(w < 600 ? "[data-in=draft]" : ".x7-field").fill(text);
        await seen(w < 600 ? "[data-a=send]" : "[data-act=send]").click();
      };

      // a refused action: the server's answer to a send from Home is an error whose step is a press
      await page.route("**/*", (r) => {
        if (r.request().method() !== "POST" || !r.request().postData()?.includes("please-refuse")) return r.fallback();
        t.diagnostic(`stood in for ${new URL(r.request().url()).pathname}`);
        return r.fulfill({ status: httpOf("internal.unexpected"), contentType: "application/json", body: JSON.stringify({ error: makeError("internal.unexpected", "trace-walk", { message: "Something went wrong on our side." }), traceId: "trace-walk" }) });
      });
      await home("please-refuse this");
      await page.waitForTimeout(3000);
      await said("refused");
      await both("1-refused");
      const report = page.getByRole("button", { name: "Report a problem" }).filter({ visible: true }).first();
      await report.click();
      await words("What is sent").waitFor();
      await said("after press");
      await both("2-pressed");
      await page.keyboard.press("Escape");
      await page.unroute("**/*");

      // a cut off answer: the AI's program dies half way
      // sent in the chat itself: Home puts its own words in front, and the stand-in reads the first word
      await home("hello there");
      await page.waitForTimeout(8000);
      await said("after hello");
      await both("3b-hello");
      const box = seen(w < 600 ? "[data-in=draft]" : "#rm-field");
      await box.fill("die now");
      await box.press("Enter");
      await page.getByRole("button", { name: "Try again" }).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(3000);
      await said("cut off");
      await both("4-cut");

      // a failed save: the same team name twice
      await page.goto(`${origin}/v2/settings`);
      await page.waitForTimeout(2000);
      await said("settings");
      await both("3a-settings");
      await words("1 person").click();
      await page.waitForTimeout(1500);
      await said("team page");
      await both("3c-team");
      for (let n = 0; n < 2; n++) {
        await words("Make a team").click();
        await seen("[data-k=tgname], input[placeholder=Finance]").fill("Finance");
        await words("Make it").click();
        await page.waitForTimeout(1500);
      }
      await words(/Pick another name/).waitFor();
      await said("failed save");
      await both("3-save");
    });
  });
}
