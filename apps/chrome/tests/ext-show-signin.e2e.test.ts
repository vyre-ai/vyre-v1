// "Show Vyre how" on sign-in pages in a real headless Chromium: every save the extension makes is watched, so a username that is kept for only a moment is seen too.
import test from "node:test";
import assert from "node:assert/strict";
import { RECORDING } from "../src/ui/recording.js";
import { clean, found, record, signIn } from "./e2e/show-signin.ts";
import { SECRET, USER } from "./e2e/show-watch.ts";

test(
  "name and password on one page: the username is never saved, not even for a moment, nor when it is corrected afterwards",
  { skip: !found || !RECORDING, timeout: 60_000 },
  async () => {
    const got = await record("/portal", async (page, stepSaved) => {
      await page.click("#e");
      await page.keyboard.type("x");
      await page.keyboard.press("Tab");
      await page.keyboard.type(SECRET);
      await page.fill("#e", "");
      await page.click("#e");
      await page.keyboard.type(USER);
      await page.click("#show");
      await stepSaved("click");
      await page.click("#p");
      await page.keyboard.press("End");
      await page.keyboard.type("9");
      await page.click("button[type=submit]");
      await page.waitForURL(/\/new/);
    });
    assert.equal(got.saves, 0, "no save held the username");
    assert.equal(got.kept.includes(USER), false, "nor is it in an address");
    assert.equal(got.kept.includes(SECRET), false);
    assert.deepEqual(got.words, [
      "Open 127.0.0.1/portal",
      "Sign in to 127.0.0.1 with Vault",
      'Click the button "Show password"',
      "Sign in to 127.0.0.1 with Vault",
    ]);
    assert.equal(got.steps[2]!.shot, null, "no picture of a page where it can be read");
  },
);

test(
  "Show password pressed before the password field was ever touched: neither the password nor the username is kept",
  { skip: !found || !RECORDING, timeout: 60_000 },
  async () => {
    const got = await record("/portal", async (page) => {
      await page.click("#show");
      await page.click("#e");
      await page.keyboard.type(USER);
      await page.click("#p");
      await page.keyboard.type(SECRET);
      await page.click("button[type=submit]");
      await page.waitForURL(/\/new/);
    });
    assert.equal(got.kept.includes(SECRET), false, "the password is not kept");
    assert.equal(got.kept.includes(USER), false, "nor the username");
    assert.equal(got.steps[1]!.shot, null, "no picture of the sign-in page");
  },
);

test(
  "the password on its own page: the username is gone from the finished recording",
  { skip: !found || !RECORDING, timeout: 60_000 },
  async () => {
    const got = await record("/name", async (page) => {
      await page.click("#e");
      await page.keyboard.type(USER);
      await page.click("button[type=submit]");
      await page.waitForURL(/\/password/);
      await page.waitForSelector("[data-vyre-recbar]", { state: "attached" });
      await page.click("#p");
      await page.keyboard.type(SECRET);
      await page.click("button[type=submit]");
      await page.waitForURL(/\/in/);
    });
    assert.equal(got.kept.includes(USER), false, "the username is not kept");
    assert.equal(got.kept.includes(SECRET), false);
    assert.deepEqual(got.words, ["Open 127.0.0.1/name", "Sign in to 127.0.0.1 with Vault"]);
  },
);

for (const [what, path, field] of [
  ["a label in another language", "/weiter-german", "#p"],
  ["boxes that do not say they take one digit", "/weiter-digits", "#c1"],
] as const)
  test(`a code field with ${what}`, { skip: !found || !RECORDING, timeout: 60_000 }, async () => {
    const got = await record(path, async (page) => {
      await page.click("#e");
      await page.keyboard.type(USER);
      await page.click("button[type=submit]");
      await page.waitForURL(/\/(german|digits)/);
      await page.waitForSelector("[data-vyre-recbar]", { state: "attached" });
      await page.click(field);
      await page.keyboard.type("493817", { delay: 30 });
      await signIn(page);
    });
    clean(got, "493817");
    assert.deepEqual(got.words, [`Open 127.0.0.1${path}`, "Sign in to 127.0.0.1 with Vault"]);
  });
