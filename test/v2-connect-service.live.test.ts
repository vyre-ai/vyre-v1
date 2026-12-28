// An agent needs a service nobody connected. The person connects it in the 2.0 chat, on a real server, and the agent goes on by itself. The service is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { network } from "./connect-walk-kit.ts";
import { scriptedModel } from "./support/eco-live.ts";
import { newOwner } from "./walk-kit.ts";

const GOOD = "fth_real_FAKEkeyVALUE0123456789abcdef"; // secret-scan: fake
const BOX = ".askc input[data-secret$=' api_key']";

for (const [name, size] of [["computer", { width: 1440, height: 900 }], ["phone", { width: 420, height: 860 }]] as const)
  test(`a service is connected in the chat and the agent goes on, on a ${name}`, { timeout: 170_000 }, async (t) => {
    const model = scriptedModel(async function* (input, run) {
      const said = input.trigger?.body ?? "";
      if (/is fathom connected/.test(said)) {
        const r = yield* run("vault_connect", { service: "Fathom", reason: "To read last week's calls.", idempotencyKey: `cs-${Math.random()}` });
        yield { type: "text", text: r.ok ? "Not yet. Add its key and I'll connect it." : "FAILED" };
      } else if (/^Not connecting Fathom/.test(said)) yield { type: "text", text: "Fine, I will leave Fathom for now." };
      else if (/^Fathom is connected/.test(said)) yield { type: "text", text: "Thanks, I can read the calls now." };
    });
    const reached: string[] = [];
    await newOwner(t, { size, model, network: network(reached) }, async ({ page, origin, ask, shot }) => {
      const agent = (await ask<{ agent: { agentId: string } }>("agents.create", { name: "Dex", role: "You help.", idempotencyKey: "cs-agent" })).agent.agentId;
      const threadId = (await ask<{ thread: { threadId: string } }>("chat.start", { kind: "chat", agentIds: [agent], idempotencyKey: "cs-chat" })).thread.threadId;
      await page.goto(`${origin}/v2/c/${threadId}`);
      await ask("chat.post", { threadId, body: "is fathom connected?", mentions: [{ kind: "agent", id: agent }], idempotencyKey: "cs-post" });
      await page.locator(BOX).waitFor();
      const text = (): Promise<string> => page.locator("body").innerText();
      assert.match(await text(), /Connect Fathom[\s\S]*To read last week's calls\.[\s\S]*sent only to api\.fathom\.ai/);
      await shot(`${name}-ask`);
      await page.emulateMedia({ colorScheme: "dark" });
      // the colours change over a moment: the picture is of the page when that is over
      // (a colour a part takes from its parent starts to change when the parent's is done, so ask until none is left)
      await page.waitForFunction(() => !document.getAnimations().some((a) => a instanceof CSSTransition), null, { polling: 100 });
      await shot(`${name}-ask-dark`);
      await page.emulateMedia({ colorScheme: "light" });

      await page.locator(BOX).fill("bad-0001");
      await page.locator('.askc [data-answer="yes"]').click();
      await page.locator('.askc [role="alert"]').waitFor();
      assert.match(await text(), /Fathom didn't accept this key/);
      await shot(`${name}-wrong`);
      assert.equal((await ask<{ items: { name: string }[] }>("vault.items.list", {})).items.filter((i) => /^Fathom/.test(i.name)).length, 0, "a wrong key is not kept");

      await page.locator('.askc [data-answer="no"]').click();
      const again = page.locator('[data-key="again"]').first();
      await again.waitFor();
      await page.getByText("Fine, I will leave Fathom for now.").first().waitFor();
      await shot(`${name}-later`);
      await again.click();
      await page.locator(BOX).fill(GOOD);
      await page.locator(BOX).press("Enter");
      await page.waitForFunction(() => !document.querySelector(".askc"));
      await page.getByText("Thanks, I can read the calls now.").first().waitFor();
      assert.match(await text(), /Fathom is connected/);
      await shot(`${name}-done`);
      assert.ok(reached.includes(GOOD), "the key was tried at the service");
      assert.equal((await page.content()).includes(GOOD), false, "the key is nowhere on the page");
      assert.equal(JSON.stringify(await ask("chat.messages.list", { threadId })).includes(GOOD), false, "nor in the chat");
    });
  });
