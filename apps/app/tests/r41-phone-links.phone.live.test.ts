// @tsx
// A link to a view opens that view on a phone (390 wide). The phone shell used to drop the hash of a link to a tab's place, so every Inbox link (Unmatched, Meetings, ...) landed on the list of inboxes.
// And the Unmatched list, once there, opens a conversation with one tap (there is no double tap on a phone).
import test from "node:test";
import assert from "node:assert/strict";
import { bootNav } from "./r32-nav-kit.test.ts";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Mail reaches a shared mailbox from a provider, and no live test has one. While `send` runs, the shared boxes count as their maker's own; then they are shared again. The Space runs in its own process, so its file is written. */
async function mailArrives<T>(dir: string, send: () => Promise<T>): Promise<T> {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { timeout: 5_000 });
  const boxes = db.prepare("SELECT id FROM mail_mailbox WHERE kind = 'shared'").all() as { id: string }[];
  const mark = (kind: "shared" | "personal"): void => {
    for (const box of boxes) db.prepare("UPDATE mail_mailbox SET kind = ? WHERE id = ?").run(kind, box.id);
  };
  mark("personal");
  try {
    return await send();
  } finally {
    mark("shared");
    db.close();
  }
}

const SCREENS = `[...document.querySelectorAll('[data-testid^="screen-"]')].map((e) => e.getAttribute("data-testid")).join(",")`;

test("phone: #main=meetings opens the Inbox on Meetings, not on the list of inboxes", async (t) => {
  const k = await bootNav({ width: 390, height: 844, scheme: "light", phone: true, tag: "phone-link-meetings" });
  if (!k) {
    t.skip("VYRE_APP_DIST required");
    return;
  }
  const { page } = k;
  try {
    // every frame from the shell's first one: the list of inboxes must never be drawn for a frame before the view the link names
    await page.addInitScript(`(function () {
      window.__sidebarFrames = 0;
      function tick() {
        if (document.querySelector('[data-testid="mobile-shell"]') && document.querySelector('[data-testid="inbox-sidebar"]')) window.__sidebarFrames++;
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    })()`);
    await page.goto(`${new URL(page.url()).origin}/inbox#main=meetings`, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" });
    await page.getByTestId("mobile-shell").waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      `[...document.querySelectorAll('[role="heading"]')].some((e) => e.innerText.trim() === "Meetings")`,
      null,
      { timeout: 20_000 },
    );
    assert.equal(await page.getByTestId("inbox-sidebar").count(), 0, "not the list of inboxes");
    assert.equal(await page.evaluate(`window.__sidebarFrames`), 0, "and not for a frame on the way");
  } finally {
    await k.close();
  }
});

test("phone: #screen=inbox.unmatched opens the Unmatched list, and one tap on a stranger opens the conversation", async (t) => {
  const k = await bootNav({ width: 390, height: 844, scheme: "light", phone: true, tag: "phone-link-unmatched" });
  if (!k) {
    t.skip("VYRE_APP_DIST required");
    return;
  }
  const { page, api } = k;
  try {
    const box = (
      await api("mail.mailbox.create", {
        kind: "shared",
        address: "hello@acme.test",
        title: "Hello",
        privacy: "space",
        idempotencyKey: "r41-box",
      })
    ).mailbox as { id: string };
    const ingested = (await mailArrives(k.space.dir, () =>
      api("mail.ingest", {
        source: "imap",
        mailboxId: box.id,
        providerId: "prov-r41",
        rfcMessageId: "<dana-r41@fox.test>",
        direction: "in",
        from: { address: "dana@fox.test", name: "Dana Fox" },
        to: [{ address: "hello@acme.test" }],
        subject: "Engagement papers",
        text: "Please find my papers attached.",
        receivedAt: Date.now(),
        idempotencyKey: "r41-ingest",
      }),
    )) as { linked: string };
    assert.equal(ingested.linked, "none", "a stranger stays unmatched");
    await page.addInitScript(`(function () {
      window.__sidebarFrames = 0;
      function tick() {
        if (document.querySelector('[data-testid="mobile-shell"]') && document.querySelector('[data-testid="inbox-sidebar"]')) window.__sidebarFrames++;
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    })()`);
    await page.goto(`${new URL(page.url()).origin}/inbox#screen=inbox.unmatched`, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" });
    await page.getByTestId("inbox-unmatched").waitFor({ timeout: 30_000 });
    assert.equal(
      await page.evaluate(`window.__sidebarFrames`),
      0,
      "the list of inboxes is not drawn for a frame before Unmatched",
    );
    const row = page.getByText("Dana Fox").first();
    await row.waitFor({ timeout: 20_000 });
    const before = (await page.evaluate(SCREENS)) as string;
    await row.click();
    await page.waitForFunction(`(${SCREENS}) !== ${JSON.stringify(before)}`, null, { timeout: 10_000 });

    // and a tap of the person's own replaces the link: Back to the list of inboxes, a row, and that row's list shows, not the Unmatched list the address still names
    await page.goto(`${new URL(page.url()).origin}/inbox#screen=inbox.unmatched`, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" });
    await page.getByTestId("inbox-unmatched").waitFor({ timeout: 30_000 });
    await page.getByTestId("phone-back-to-inboxes").click();
    await page.getByTestId("row-nav:view:contact").first().click();
    await page.waitForFunction(
      `[...document.querySelectorAll('[role="heading"]')].some((e) => e.innerText.trim() === "By contact")`,
      null,
      { timeout: 10_000 },
    );
    assert.equal(await page.getByTestId("inbox-unmatched").count(), 0, "the Unmatched list is gone");
  } finally {
    await k.close();
  }
});
