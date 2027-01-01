// A new owner asks about a file on its own page in 2.0: the agent is shown working on it, its change appears old and new without a reload, Undo brings the old words back and Keep leaves the new ones.
// Real server, real browser, a stand-in AI that does exactly what the message says; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newOwner } from "./walk-kit.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const cli = { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

for (const size of [{ width: 1440, height: 900 }, { width: 420, height: 900 }]) {
  test(`a file is changed by asking on its page, then taken back or kept, at ${size.width} wide`, { timeout: 200_000 }, async (t) => {
    await newOwner(t, { size, cli }, async ({ page, origin, ask, shot }) => {
      const seen = (s: string) => page.locator(s).filter({ visible: true }).first();
      await page.goto(`${origin}/v2`);
      if (size.width < 600) await page.getByText("Bring in your files").click();
      else await seen("[data-act=open-tool][data-k=files]").click();
      await seen('summary[aria-label="Add"]').click();
      const [picker] = await Promise.all([page.waitForEvent("filechooser"), seen("[data-a=add]").click()]);
      await picker.setFiles([{ name: "plan.md", mimeType: "text/markdown", buffer: Buffer.from("Call Dana on Friday.\n") }]);
      const row = seen('[data-a=open][data-name="plan.md"]');
      const id = await row.getAttribute("data-id");
      await row.click();
      await page.getByText("Call Dana on Friday.").filter({ visible: true }).first().waitFor();
      await shot(`ask-${size.width}-1-open`);

      const say = async (words: string): Promise<void> => {
        const box = page.locator("textarea, input[type=text], [contenteditable=true]").filter({ visible: true }).last();
        await box.fill(`toolslow 4000 files_write ${JSON.stringify({ fileId: id, content: { text: words } })}`);
        await box.press("Enter");
      };
      const now = async (): Promise<string> => (await ask<{ text: string }>("files.read", { fileId: id })).text;

      await say("Call Dana on Monday.\n");
      await seen('[data-wk="working"]').waitFor();
      await shot(`ask-${size.width}-2-working`);
      await seen('[data-wk="changed"]').waitFor();
      assert.match(await seen(".chg del").innerText(), /Friday/);
      // the page still says where the file lives, and a long answer stays inside it
      await seen(".v2-view .vh, .v2-view").getByText("Personal").first().waitFor();
      assert.ok(await seen(".ans").evaluate((n) => n.scrollWidth <= n.clientWidth + 1), "the answer does not run off the page");
      await shot(`ask-${size.width}-3-changed`);
      await seen('.wk [data-a="unwork"]').click();
      await page.getByText(/is back/).filter({ visible: true }).first().waitFor();
      assert.equal(await now(), "Call Dana on Friday.\n");
      await shot(`ask-${size.width}-4-undone`);

      await say("Call Dana on Tuesday.\n");
      await seen('[data-wk="changed"]').waitFor();
      await seen('.wk [data-a="keep"]').click();
      await seen('[data-wk="changed"]').waitFor({ state: "detached" });
      await page.getByText("Call Dana on Tuesday.").filter({ visible: true }).first().waitFor();
      assert.equal(await now(), "Call Dana on Tuesday.\n");
      await shot(`ask-${size.width}-5-kept`);
    });
  });
}
