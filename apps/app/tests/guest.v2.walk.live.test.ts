// @tsx
// A guest on the Vyre 2.0 screens, on the production export and a real daemon: invited by the real invite, joined through the join screens, then only what was shared is listed, the conversation reads and takes a
// message, the other channel is not named anywhere, and on a phone the list and the chat are one screen each.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { guestWalk } from "./guest-v2-kit.test.ts";

test("guest walk on 2.0: join, only what was shared, read, post, phone", (t) =>
  guestWalk(t, async ({ call, ch, origin, out, guest }) => {
    const g = await guest("reply", "gus@example.com");
    const page = g.page;
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await call("chat.post", { threadId: ch.mainThreadId, body: "Glad you joined us.", idempotencyKey: "g2-m" });
    await page.waitForTimeout(6000);
    await page.screenshot({ path: path.join(out, "0-after-join.png") });
    fs.writeFileSync(path.join(out, "after-join.txt"), `${page.url()}\n${await page.locator("body").innerText()}`);
    await page.goto(`${origin}/`, { waitUntil: "load" });
    await page
      .getByRole("navigation", { name: "Shared with you" })
      .getByText("partners", { exact: true })
      .waitFor({ timeout: 30_000 });
    await page.getByText("Glad you joined us.").first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(out, "1-wide.png") });
    const text = await page.locator("body").innerText();
    fs.writeFileSync(path.join(out, "wide.txt"), `${page.url()}\n${text}`);
    assert.ok(!text.includes("internal"), "no other channel is named");
    const buttons = await page
      .locator("button:visible, [role=button]:visible, a:visible")
      .evaluateAll((els) =>
        els.map(
          (e) => `${e.tagName} | ${e.getAttribute("aria-label") ?? ""} | ${(e.textContent ?? "").trim().slice(0, 40)}`,
        ),
      );
    fs.writeFileSync(path.join(out, "buttons.txt"), buttons.join("\n"));
    // everything a guest can press, and nothing Vyre would refuse them
    const names = buttons.map(
      (b) =>
        b
          .split(" | ")
          .slice(1)
          .find((x) => x !== "") ?? "",
    );
    assert.deepEqual(
      [...new Set(names)].sort(),
      ["#partners", "Copy", "Heart", "Reply", "Send", "Sign out"],
      "the buttons a guest is offered",
    );
    assert.ok(!/\bThread\b/.test(await page.locator(".rm-proj").first().innerText()), "the chat carries its own name");
    await page.locator("textarea:visible, [contenteditable=true]:visible").first().click();
    await page.keyboard.type("Hello from the guest");
    await page.keyboard.press("Enter");
    await page.getByText("Hello from the guest").first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(out, "2-posted.png") });
    const mine = await call("chat.messages.list", { threadId: ch.mainThreadId });
    assert.ok(
      (mine.messages as { body?: string }[]).some((m) => m.body === "Hello from the guest"),
      "the owner sees what the guest posted",
    );
    await page.setViewportSize({ width: 420, height: 860 });
    await page.goto(`${origin}/v2?theme=dark`, { waitUntil: "load" });
    await page.getByRole("navigation", { name: "Shared with you" }).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(out, "3-phone-list.png") });
    await page.getByRole("button", { name: "partners" }).click();
    await page.getByText("Hello from the guest").first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(out, "4-phone-chat.png") });
    await page.getByRole("button", { name: "Back" }).first().click();
    await page.getByRole("navigation", { name: "Shared with you" }).waitFor({ timeout: 10_000 });
    assert.deepEqual(errors, [], "no page error");
  }));
