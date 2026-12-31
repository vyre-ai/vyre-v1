// What is typed into the box of the Vault window may be a key. It goes to the Vault or stays in the box, and never to an agent as a message.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/tests/shoot.ts
import assert from "node:assert/strict";
import { t, withShell } from "./tests/shell-kit.ts";

t("words the Vault cannot take yet stay in the box and are not asked of anyone", () =>
  withShell(async (h) => {
    await h.page.evaluate(() => {
      const b = document.createElement("button");
      b.dataset["act"] = "open-tool";
      b.dataset["k"] = "vault";
      document.querySelector("[data-act]")!.parentElement!.append(b);
      b.click();
    });
    await h.page.waitForSelector("[data-stub=vault]");
    const before = await h.page.evaluate(() => ({ acts: window.__shell.acts.length, log: window.__shell.log.length }));
    await h.page.fill(".sg-dockbar .x7-field", "sk-not-a-real-key-0000");
    await h.page.press(".sg-dockbar .x7-field", "Enter");
    const after = await h.page.evaluate((n) => ({ acts: window.__shell.acts.slice(n.acts), said: window.__shell.log.slice(n.log).filter((l) => l.startsWith("say ")), words: document.querySelector<HTMLTextAreaElement>(".sg-dockbar .x7-field")!.value }), before);
    assert.deepEqual(after.said, ["say vault: sk-not-a-real-key-0000"]);
    assert.ok(!JSON.stringify(after.acts).includes("sk-not-a-real-key"), "nothing that acts was handed the key");
    assert.equal(after.words, "sk-not-a-real-key-0000");
  }, { reads: { "test.vault": 1 } }));
