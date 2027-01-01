// The envelope at the top of the window opens Mail on what waits, also when Mail already stands on another tab.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

// @reads /ui/src/v2/shell/actions.ts
// @reads /ui/src/v2/mail/index.ts
after(closeBrowser);

test("the envelope opens Mail on the Waiting tab", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 900 } });
  await s.click("[data-act=open-mail]");
  await s.waitFor(".v2-mail >> text=wait for you");
  await s.click(".v2-mail [data-a=view][data-k=mail]");
  await s.waitFor(".v2-mail >> text=arrived since yesterday");
  await s.click("[data-act=open-mail]");
  await s.waitFor(".v2-mail >> text=wait for you");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
