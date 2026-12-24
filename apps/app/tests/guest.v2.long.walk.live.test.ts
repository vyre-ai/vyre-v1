// @tsx
// A guest who is let into many chats while they write: what they were writing stays where it is, the list goes on to the last chat, and it scrolls there. On the production export and a real daemon.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { guestWalk } from "./guest-v2-kit.test.ts";

test("guest on 2.0: new chats never push away a half written message, and a long list is whole", (t) =>
  guestWalk(t, async ({ call, origin, out, guest }) => {
    const { page, personId } = await guest("reply", "gus@example.com");
    await page.goto(`${origin}/v2`, { waitUntil: "load" });
    const box = page.locator("textarea:visible").first();
    await box.fill("Half a thought", { timeout: 30_000 });
    const list = page.getByRole("navigation", { name: "Shared with you" });
    const room = async (i: number) => {
      const c = (await call("channels.create", { name: `room-${i}`, visibility: "invite", memberIds: [personId], agentIds: [], idempotencyKey: `g2-room-${i}` })).channel as { channelId: string };
      await call("access.share", { subject: { kind: "person", id: personId }, resource: { type: "channel", id: c.channelId }, level: "use", idempotencyKey: `g2-share-${i}` });
    };
    // more chats than one answer of the server holds
    for (let i = 1; i <= 60; i += 10) await Promise.all(Array.from({ length: 10 }, (_x, k) => room(i + k)));
    await list.getByText("room-60", { exact: true }).waitFor({ state: "attached", timeout: 30_000 });
    assert.equal(await list.getByText(/^room-\d+$/).count(), 60, "every chat is in the list");
    assert.equal(await box.inputValue(), "Half a thought", "what they were writing is still there");
    assert.equal(await list.locator("[aria-current=page]").innerText().then((x) => x.replace(/\s/g, "")), "#partners", "in the chat they were writing it in");
    // they look at another chat and come back: the words wait where they were typed, and show nowhere else
    await list.getByText("room-60", { exact: true }).click();
    await page.locator(".rm-proj", { hasText: "room-60" }).first().waitFor({ timeout: 30_000 });
    assert.equal(await box.inputValue(), "", "another chat does not show them");
    await list.getByText("partners", { exact: true }).click();
    await page.locator(".rm-proj", { hasText: "partners" }).first().waitFor({ timeout: 30_000 });
    assert.equal(await box.inputValue(), "Half a thought", "back in the chat, they are there again");
    await page.goto(`${origin}/v2?theme=dark`, { waitUntil: "load" });
    await list.getByText("room-60", { exact: true }).waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(out, "9-long-dark.png") });
    await list.getByText("room-60", { exact: true }).click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(out, "10-long-last.png") });
    assert.ok(await list.getByRole("button", { name: "Sign out" }).isVisible(), "a long list leaves the last line in reach");
  }));
