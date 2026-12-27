// "Add a goal" on a phone, in the real app: the page of a project without a goal, the press, and the project's main chat with the sentence begun in its box. Pictures in light and dark at 420 wide.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "../apps/app/tests/viewers-harness.test.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

for (const scheme of ["light", "dark"] as const)
  test(`Add a goal on a phone begins the sentence in the project's main chat (${scheme})`, { timeout: 110_000 }, async (t) => {
    const s = await session(t, { width: 420, height: 900 }, scheme);
    if (!s) return;
    const { page, web } = s;
    try {
      const project = await s.call("projects.create", { type: "project", title: "Website", idempotencyKey: "pg-1" });
      const id = (project.projectId ?? project.project?.projectId) as string;
      const main = (project.mainThreadId ?? (await s.call("channels.get", { channelId: project.channelId })).channel.mainThreadId) as string;
      await s.call("chat.post", { threadId: main, body: "Hello from the main chat", idempotencyKey: "pg-2" });
      await page.goto(`${web.origin}/v2/w/goal/${id}`);
      const add = page.locator("[data-ga=begin]");
      await add.waitFor({ timeout: 20_000 });
      await s.shot(`phone-goal-1-page-${scheme}`);
      await add.click();
      const box = page.locator("textarea[data-in=draft]");
      await box.waitFor({ timeout: 15_000 });
      await page.waitForFunction(() => (document.querySelector("textarea[data-in=draft]") as HTMLTextAreaElement | null)?.value === "Set a goal to ", null, { timeout: 10_000 });
      await page.getByText("Hello from the main chat").first().waitFor({ timeout: 10_000 });
      assert.equal(new URL(page.url()).pathname, `/v2/p/${id}/t/${main}`);
      // the person goes on typing at once, behind the beginning
      await page.keyboard.type("have the site live on Friday");
      assert.equal(await box.inputValue(), "Set a goal to have the site live on Friday");
      await s.shot(`phone-goal-2-chat-${scheme}`);
      await page.goBack();
      await add.waitFor({ timeout: 10_000 });
      // pressed without internet: the page says so, and the chat opens by itself once the line is back
      await page.context().setOffline(true);
      await add.click();
      await page.getByText("This chat opens when your connection is back.").waitFor({ timeout: 10_000 });
      await s.shot(`phone-goal-3-offline-${scheme}`);
      await page.context().setOffline(false);
      await box.waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, `/v2/p/${id}/t/${main}`);
      assert.equal(await box.inputValue(), "Set a goal to have the site live on Friday", "the words typed before stay, and the beginning is not written twice");
      assert.deepEqual(s.errors, []);
    } finally {
      await s.close();
    }
  });
