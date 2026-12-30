// A plan and a held send are put away on the page: the card goes, one line stays that brings it back, and nothing is allowed or denied. On a computer and at phone width, light and dark.
// Real server, real browser, a stand-in AI that does exactly what the message says; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newOwner } from "./walk-kit.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const cli = { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

for (const size of [{ width: 1440, height: 900 }, { width: 420, height: 900 }]) {
  test(`a plan card and a send card are put away and brought back, at ${size.width} wide`, { timeout: 220_000 }, async (t) => {
    await newOwner(t, { size, cli }, async ({ page, origin, ask, shot }) => {
      const w = size.width;
      const seen = (s: string) => page.locator(s).filter({ visible: true }).first();
      const words = (s: string | RegExp) => page.getByText(s).filter({ visible: true }).first();
      const both = async (name: string): Promise<void> => {
        await shot(`away-${w}-${name}`);
        await page.emulateMedia({ colorScheme: "dark" });
        await shot(`away-${w}-${name}-dark`);
        await page.emulateMedia({ colorScheme: "light" });
      };
      const say = async (text: string): Promise<void> => {
        const box = seen(w < 600 ? "[data-in=draft]" : "#rm-field");
        await box.fill(text);
        await box.press("Enter");
      };
      await page.goto(`${origin}/v2`);
      const home = seen(w < 600 ? "[data-in=draft]" : ".x7-field");
      await home.fill("Hello there");
      await seen(w < 600 ? "[data-a=send]" : "[data-act=send]").click();
      // the phone sends a moment after the press, so ask until the chat is there
      const chats = (): Promise<{ threads: { threadId: string }[] }> => ask("threads.list_with_state", { state: "all" });
      let listed = await chats();
      for (let n = 0; n < 100 && !listed.threads[0]; n++) {
        await page.waitForTimeout(200);
        listed = await chats();
      }
      const threadId = listed.threads[0]!.threadId;
      await ask("threads.set_mode", { threadId, mode: "auto", idempotencyKey: "w-auto" });
      const needs = async (): Promise<number> => (await ask<{ items: unknown[] }>("tasks.needs_you", {})).items.length;
      const holds = async (): Promise<number> => (await ask<{ holds: unknown[] }>("gate.holds.list", { states: ["held"] })).holds.length;

      /** presses the cross on the only open card, and brings it back */
      const awayAndBack = async (kind: string, title: RegExp): Promise<void> => {
        const back = page.locator(".ref.quiet").filter({ hasText: title }).locator("button").filter({ visible: true });
        const cross = page.locator("button.qaway").filter({ visible: true });
        // a card that just took another's place takes no press for a moment, so press again as a person would
        const putAway = async (): Promise<void> => {
          for (let n = 0; n < 5 && await cross.count(); n++) {
            await cross.click();
            if (await back.waitFor({ timeout: 1500 }).then(() => true, () => false)) break;
          }
          await back.waitFor();
          await cross.waitFor({ state: "detached" });
        };
        await words(title).waitFor();
        await cross.waitFor();
        await both(`${kind}-1-card`);
        const waiting = await needs();
        await putAway();
        assert.equal(await needs(), waiting - 1, "it no longer waits for them");
        await page.reload();
        await back.waitFor();
        await both(`${kind}-2-away`);
        await back.click();
        await cross.waitFor();
        assert.equal(await needs(), waiting, "and it waits again");
        await putAway();
      };

      await say(`tool plan_propose ${JSON.stringify({ threadId, title: "Send the letters", steps: [{ text: "Write it" }] })}`);
      await awayAndBack("plan", /Send the letters/);

      const box = await ask<{ mailbox: { id: string } }>("mail.mailbox.create", { kind: "shared", address: "hello@harbor.test", title: "Hello", privacy: "space", idempotencyKey: "w-box" });
      await say(`tool mail_send ${JSON.stringify({ mailboxId: box.mailbox.id, to: [{ address: "dana@fox.test" }], subject: "Your engagement letter", text: "Please sign by Friday.", idempotencyKey: "w-send" })}`);
      await awayAndBack("send", /Your engagement letter|dana@fox\.test/);
      assert.equal(await holds(), 1, "still held: neither sent nor turned down");
    });
  });
}
