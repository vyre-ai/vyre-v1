// The mail jobs behind "More" (the others are in v2-more-jobs.live.test.ts): start in a /v2 window, press More and its line,
// do the job with the old page's own buttons, check it through the API, and press "Back to Vyre 2.0".
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { bootScreens, browserOrSkip, seat } from "./support/mail-browser.ts";
import { ownAgent } from "../apps/app/tests/real-app-harness.test.ts";
import { PASSWORD, setSignInApp, signInAs, unlockVault, until } from "./support/mail-world.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

const SHOTS = process.env["VYRE_VIEWER_SHOTS"] ?? "/tmp/v2jobs-shots";
const SEEN = `[...document.querySelectorAll('[data-testid],button,[role=menuitem]')].filter(e=>e.getBoundingClientRect().width>0).map(e=>(e.getAttribute('data-testid')||e.tagName.toLowerCase())+'='+(e.getAttribute('aria-label')||e.innerText||'').replace(/\\s+/g,' ').slice(0,40)).filter(x=>!/^(title-|nav-|rail|space-)/.test(x)).join('; ')`;

/** One job: a failure carries a screenshot path and what was on the screen. */
async function job(t: test.TestContext, page: Page, name: string, run: () => Promise<void>): Promise<void> {
  await t.test(name, async () => {
    try {
      await run();
    } catch (e) {
      const shot = `${SHOTS}/${name.replace(/\W+/g, "-")}.png`;
      await page.screenshot({ path: shot }).catch((x: unknown) => console.log(`no screenshot: ${String(x)}`));
      const seen = String(await page.evaluate(SEEN).catch(() => "")).slice(0, 2500);
      console.log(`FAILED ${name}: ${(e as Error).message.slice(0, 700)}\nshot: ${shot}\nat: ${page.url()}\nsaw: ${seen}`);
      throw new Error(`${(e as Error).message.slice(0, 700)}\nshot: ${shot}\nat: ${page.url()}\nsaw: ${seen}`);
    }
  });
}

const where = (page: Page): string => { const u = new URL(page.url()); return u.pathname + u.search; };

/** Open the /v2 window, press More and its line, and wait for the old page. Answers where we started. */
async function behindMore(page: Page, origin: string, path: string, line: string): Promise<string> {
  await page.goto(origin + path);
  await page.locator('button[data-act="more"]').last().click({ timeout: 20_000 });
  const started = where(page);
  await page.getByRole("menuitem", { name: line, exact: true }).click({ timeout: 5_000 });
  await page.getByTestId("back-to-vyre").waitFor({ timeout: 15_000 });
  return started;
}

async function backTo(page: Page, started: string): Promise<void> {
  await page.getByTestId("back-to-vyre").click({ timeout: 5_000 });
  await page.waitForURL((u: URL) => u.pathname + u.search === started, { timeout: 10_000 });
  await page.locator('button[data-act="more"]').last().waitFor({ timeout: 15_000 });
}

test("jobs behind More: write and send a mail, read a whole thread", { timeout: 100_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") return t.skip(env);
  const s = await bootScreens({ kind: "team" }, env);
  try {
    const w = s.world;
    await unlockVault(w);
    await ownAgent((cap, input) => w.owner.ok(cap, input)); // without one the first page opens instead of the shell
    const tail = "The gate code is 4417.";
    const text = `The berth is free from Monday, shall I hold it? ${"The harbour office needs an answer in writing before the week is out. ".repeat(4)}${tail}`;
    w.fake.open("google", "olivia@gmail.test", [{ from: "pat@acme.test", subject: "Harbour berth", text }]);
    await setSignInApp(w, "google", { id: "live-client.apps.googleusercontent.com", secret: "live-client-secret-GOCSPX" });
    await signInAs(w, w.owner, "google", "olivia@gmail.test");
    const conversationId = await until(async () => (await w.owner.ok("inbox.list_by_contact", {})).rows[0]?.id, "the mail");
    const { page } = await seat(s, w.owner, "Owner");
    await page.goto(`${s.web.origin}/v2`);
    const lock = page.getByTestId("lock-password");
    if (await lock.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
      await lock.fill(PASSWORD);
      await lock.press("Enter");
    }
    /** The first-run "AI for your company" sheet covers the old page for a new person. */
    const notNow = async (): Promise<void> => {
      const b = page.getByTestId("onboarding-close");
      if (await b.waitFor({ timeout: 4_000 }).then(() => true, () => false)) await b.click();
    };

    await job(t, page, "write a mail and send it", async () => {
      const started = await behindMore(page, s.web.origin, "/v2/w/mail", "Write a new mail");
      await notNow();
      // The old page's way to write by hand is the box under a contact already in the Inbox.
      // On a wide screen one press selects a row and two open it.
      await page.getByTestId(`row-line:${conversationId}`).dblclick({ timeout: 8_000 });
      await page.getByTestId("contact-composer").waitFor({ timeout: 8_000 });
      // The box starts as a reply in the last thread; its picker offers "New email", which has a subject of its own.
      await page.getByTestId("reply-in-pick").click({ timeout: 5_000 });
      await page.getByTestId("menu-item-New Email").click({ timeout: 5_000 });
      await page.getByTestId("contact-subject").fill("Berth held", { timeout: 5_000 });
      await page.getByTestId("contact-composer").getByTestId("composer-field").fill("Please hold the berth from Monday.", { timeout: 5_000 });
      await page.getByTestId("contact-composer").getByRole("button", { name: /^Send/ }).last().click({ timeout: 5_000 });
      // A person's mail waits a few seconds so it can be undone. This world's clock stands still, so move it past the wait.
      await page.getByText(/^Sending from/).waitFor({ timeout: 8_000 });
      w.clock.t += 15_000;
      const sent = await until(async () => w.fake.sent.find((m: { text: string }) => m.text.includes("hold the berth from Monday")) ?? null, "the fake provider got the mail");
      assert.deepEqual(sent.to, ["pat@acme.test"]);
      assert.equal(sent.subject, "Berth held");
      await backTo(page, started);
    });

    // 1.0 has no empty mail form: "New message" asks the assistant to draft it (shell/providers/inbox-data.ts).
    await job(t, page, "write to someone new: the assistant is asked to draft it", async () => {
      await behindMore(page, s.web.origin, "/v2/w/mail", "Write a new mail");
      await notNow();
      await page.getByTestId("inbox-new").click({ timeout: 8_000 });
      await page.getByText("Say who to write to and what about.").first().waitFor({ timeout: 8_000 });
    });

    // an old conversation address is checked in front.test.ts: this harness serves every page as asked for on the old screens
    await job(t, page, "read the whole thread: 2.0 Mail shows it itself", async () => {
      await page.goto(`${s.web.origin}/v2/w/mail/${conversationId}`);
      await page.getByText(tail).first().waitFor({ timeout: 10_000 });
    });
  } finally {
    await s.close();
  }
});
