// Pressing an agent opens your one chat with it, wherever it is pressed. Who the agent is opens from its name in that chat.
// @reads ui/src/v2/shell/actions.ts ui/src/v2/team/index.ts ui/src/v2/forum/index.ts ui/src/v2/forum/now.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Opened } from "../harness/browser.ts";

test.after(closeBrowser);
const NOW = "2026-12-17T09:00:00Z";
const NAME = '.x7-path [data-act="crumb-agent"]';

async function chatWith(s: Opened, name: string): Promise<void> {
  await s.waitFor(".v2-room .rm-comp");
  await s.page.waitForFunction(`document.querySelector(${JSON.stringify(NAME)})?.textContent === ${JSON.stringify(name)}`);
}

test("an agent pressed in Team opens the chat, and its name there opens who it is", async () => {
  const s = await openSurface("shell", { now: NOW, size: { width: 1440, height: 900 } });
  try {
    await s.click('.x7-wall [data-act="open-tool"][data-k="team"]');
    await s.waitFor(".gr .ag");
    await s.click('.ag[data-id="otto"]');
    await chatWith(s, "Otto");
    assert.equal(await s.page.locator(".v2-team .on .big").count(), 0, "no profile comes first");
    await s.click(NAME);
    await s.waitFor(".v2-team .on .big");
    assert.equal(await s.page.locator(".v2-team .on aside").innerText().then((t) => t.includes("Otto")), true);
    assert.deepEqual(s.errors(), []);
  } finally {
    await s.close();
  }
});
