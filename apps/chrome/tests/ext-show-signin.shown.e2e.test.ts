// "Show Vyre how" where a password or a code can be read on the page: shown, swapped, typed in a pause, or a box for each digit. Real headless Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { RECORDING } from "../src/ui/recording.js";
import { clean, found, record, signIn } from "./e2e/show-signin.ts";
import { SECRET, USER } from "./e2e/show-watch.ts";

test(
  "Show password puts a new field in its place, before or after typing",
  { skip: !found || !RECORDING, timeout: 60_000 },
  async () => {
    for (const first of [true, false])
      clean(
        await record("/swap", async (page) => {
          if (first) await page.click("#show");
          await page.click("#p");
          await page.keyboard.type(SECRET);
          if (!first) await page.click("#show");
          await page.click("#p");
          await page.keyboard.type("9");
          await signIn(page);
        }),
      );
  },
);

test("a password field that can be read from the start", { skip: !found || !RECORDING, timeout: 60_000 }, async () => {
  clean(
    await record("/open", async (page) => {
      await page.click("#e");
      await page.keyboard.type(USER);
      await page.click("#p");
      await page.keyboard.type(SECRET);
      await signIn(page);
    }),
  );
});

test(
  "the password is typed and shown in a pause, and corrected after it",
  { skip: !found || !RECORDING, timeout: 60_000 },
  async () => {
    clean(
      await record("/swap", async (page, _saved, control) => {
        await control("pause");
        await page.click("#p");
        await page.keyboard.type(SECRET);
        await page.click("#show");
        await control("resume");
        await page.click("#p");
        await page.keyboard.type("9");
        await signIn(page);
      }),
    );
  },
);

test(
  "a code by text message after a Next button in another language, with Resend pressed",
  { skip: !found || !RECORDING, timeout: 60_000 },
  async () => {
    const got = await record("/weiter", async (page) => {
      await page.click("#e");
      await page.keyboard.type(USER);
      await page.click("button[type=submit]");
      await page.waitForURL(/\/code/);
      await page.waitForSelector("[data-vyre-recbar]", { state: "attached" });
      await page.click("#again");
      await page.click("#p");
      await page.keyboard.type("493817");
      await signIn(page);
    });
    clean(got, "493817");
  },
);

test("a code with a box for each digit", { skip: !found || !RECORDING, timeout: 60_000 }, async () => {
  const got = await record("/boxes", async (page) => {
    await page.click("#c0");
    await page.keyboard.type("493817", { delay: 30 });
    await signIn(page);
  });
  clean(got);
  assert.deepEqual(got.words, ["Open 127.0.0.1/boxes", "Sign in to 127.0.0.1 with Vault"]);
});

test(
  "an ordinary page still keeps what was typed and its pictures",
  { skip: !found || !RECORDING, timeout: 60_000 },
  async () => {
    const got = await record("/normal", async (page, stepSaved) => {
      await page.click("#n");
      await page.keyboard.type("Daniel");
      await page.click("#z");
      await stepSaved("type"); // a person is slower than a picture
      await page.keyboard.type("94107");
      await page.click("#save");
      await stepSaved("click");
    });
    assert.ok(got.kept.includes("Daniel") && got.kept.includes("94107"), "a zip code is not a sign-in code");
    assert.equal(got.steps.length, 4);
    // Chrome refuses a picture when it is asked for too many in a second, and that step then has none
    assert.ok(got.steps[0]!.shot && got.steps[3]!.shot && got.pictures >= 3, "it has its pictures");
  },
);
