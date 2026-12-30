// @tsx
// The odd ways a guest can go on 2.0: addresses that are not theirs, a chat they may only read, and being taken out of the channel while they look at it. On the production export and a real daemon.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { guestWalk } from "./guest-v2-kit.test.ts";

test("guest on 2.0: no address leads past what was shared, reading only shows no message box, and being taken out closes the open chat", (t) =>
  guestWalk(t, async ({ call, ch, origin, out, guest }) => {
    // an address that is not theirs, an old one and a made-up one all come out at what was shared, and stay there after a reload
    const { page, personId: gusId } = await guest("reply", "gus@example.com");
    const places: string[] = [];
    for (const at of ["/v2/settings", "/v2/team", "/v2/files", "/v2/no-such-place", "/?old", "/console", `/v2/c/${ch.mainThreadId}`]) {
      await page.goto(`${origin}${at}`, { waitUntil: "load" });
      await page.reload({ waitUntil: "load" });
      if (at === "/?old") await page.getByTestId("back-to-vyre").click({ timeout: 10_000 }); // the one way to the old screens has a way back
      await page.getByRole("navigation", { name: "Shared with you" }).waitFor({ timeout: 30_000 });
      assert.equal(await page.getByTestId("back-to-vyre").count(), 0, `${at} ends on 2.0`);
      places.push(`== ${at} -> ${page.url()}\n${(await page.locator("body").innerText()).slice(0, 600)}`);
      await page.screenshot({ path: path.join(out, `5${at.replace(/[^a-z-]+/g, "_").slice(0, 24)}.png`) });
    }
    fs.writeFileSync(path.join(out, "places.txt"), places.join("\n"));

    // an address nobody can read, reached inside the page (the test server refuses to serve one): the list is still there
    await page.evaluate(() => {
      history.pushState(null, "", "/v2/c/%E0%A4%A");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await page.waitForTimeout(500);
    await page.getByRole("navigation", { name: "Shared with you" }).waitFor({ timeout: 30_000 });

    // old links: a second channel opens itself, never the first one; what is not theirs says so and opens no chat. Wide and on a phone.
    const two = (await call("channels.create", { name: "second", visibility: "public", memberIds: [], agentIds: [], idempotencyKey: "g2-second" })).channel as { channelId: string; mainThreadId: string };
    const shut = (await call("channels.create", { name: "shut", visibility: "invite", memberIds: [], agentIds: [], idempotencyKey: "g2-shut" })).channel as { channelId: string };
    await call("channels.members.add", { channelId: two.channelId, personIds: [gusId], idempotencyKey: "g2-gus-two" });
    await call("chat.post", { threadId: two.mainThreadId, body: "Words of the second.", idempotencyKey: "g2-m-two" });
    for (const width of [1440, 420]) {
      await page.setViewportSize({ width, height: 860 });
      await page.goto(`${origin}/open/channel/${two.channelId}`, { waitUntil: "load" });
      await page.locator(".rm-conv").getByText("Words of the second.").waitFor({ timeout: 30_000 });
      assert.equal(new URL(page.url()).pathname, `/v2/c/${two.mainThreadId}`);
      for (const at of [`/open/channel/${shut.channelId}`, "/open/record/rec_01a2a5c444a745bf9095cd50625b542a", "/open/task/tsk_", "/open/place/console"]) {
        await page.goto(`${origin}${at}`, { waitUntil: "load" });
        await page.getByText(/^This (chat )?is not here, or you may not see it\.$/).waitFor({ timeout: 30_000 });
        assert.equal(await page.locator("textarea:visible").count(), 0, `${at} at ${width}: no box to write to somebody else in`);
        await page.screenshot({ path: path.join(out, `5-link-${width}${at.replace(/[^a-z]+/g, "_").slice(0, 20)}.png`) });
      }
    }

    // a guest who may only read: the words, no message box, and one line that says so
    const v = await guest("view", "vera@example.com", { first: "Vera", last: "View", user: "vera" });
    await call("chat.post", { threadId: ch.mainThreadId, body: "Read this, Vera.", idempotencyKey: "g2-m2" });
    await v.page.getByText("Read this, Vera.").first().waitFor({ timeout: 30_000 });
    await v.page.getByText("You can read this chat, but not write in it.").waitFor({ timeout: 10_000 });
    assert.equal(await v.page.locator("textarea:visible").count(), 0, "no message box");
    await v.page.screenshot({ path: path.join(out, "6-reads-only.png") });

    // taken out while the chat is open: it closes by itself
    await call("access.unshare", { subject: { kind: "person", id: v.personId }, resource: { type: "channel", id: ch.channelId }, idempotencyKey: "g2-out" });
    await v.page.getByText("Read this, Vera.").first().waitFor({ state: "hidden", timeout: 20_000 });
    await v.page.waitForTimeout(1500);
    await v.page.screenshot({ path: path.join(out, "7-taken-out.png") });
    assert.ok(!(await v.page.locator("body").innerText()).includes("partners"), "and the list no longer names it");
    await v.page.getByText("Nothing is shared with you.").waitFor({ timeout: 10_000 });
    // the address of that chat, opened again, says why there is nothing
    await v.page.goto(`${origin}/v2/c/${ch.mainThreadId}`, { waitUntil: "load" });
    await v.page.getByText("This chat is not here, or you may not see it.").waitFor({ timeout: 30_000 });
    assert.ok(!(await v.page.locator("body").innerText()).includes("partners"), "and does not name it");
    await v.page.screenshot({ path: path.join(out, "7-taken-out-again.png") });
    // let back in while that page is open: the chat is there again, whole, without a reload; and out once more
    const vera = { subject: { kind: "person", id: v.personId }, resource: { type: "channel", id: ch.channelId } };
    await call("access.share", { ...vera, level: "view", idempotencyKey: "g2-in-again" });
    await v.page.locator(".rm-conv").getByText("Read this, Vera.").waitFor({ timeout: 30_000 });
    assert.match(await v.page.locator(".rm-proj").first().innerText(), /partners/, "with its name");
    await v.page.locator(".rm-conv").getByText("Olivia Owner").waitFor({ timeout: 30_000 });
    await v.page.screenshot({ path: path.join(out, "7-let-back-in.png") });
    await call("access.unshare", { ...vera, idempotencyKey: "g2-out-again" });
    // it closes under the reader, so the page says that, and the words are gone
    await v.page.getByText("This chat is not here, or you may not see it.").waitFor({ timeout: 30_000 });
    assert.ok(!(await v.page.locator("body").innerText()).includes("Read this, Vera."), "and nothing of it can be read");
    await v.page.setViewportSize({ width: 420, height: 860 });
    await v.page.goto(`${origin}/v2?theme=dark`, { waitUntil: "load" });
    await v.page.getByText("Nothing is shared with you.").waitFor({ timeout: 30_000 });
    await v.page.screenshot({ path: path.join(out, "8-empty-dark-phone.png") });
  }));
