// A person types a key into a 2.0 chat, on a real server: it is kept in their own Vault, and the chat, the agent, the files of the company and the browser only ever hold its name.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel } from "./support/live.ts";

const FIRST = ["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_");
const SECOND = ["ghp", "z9Y8x7W6v5U4t3S2r1Q0p9O8n7M6l5K4j3I2"].join("_");
const THIRD = ["ghp", "b7N3m9K2j5H8g1F4d6S0a2P5o8I1u4Y7t3R6"].join("_");
const FOURTH = ["ghp", "q5W8e1R4t7Y2u9I3o6P0a4S7d1F8g5H2j9K3"].join("_");
const DONE = "I have the name of the key.";

test("a key typed on Home and in a chat is kept in the Vault, and nobody else sees it", { timeout: 170_000 }, async (t) => {
  const told: string[] = [];
  const model = scriptedModel(async function* (input) {
    told.push(JSON.stringify(input));
    yield { type: "text", text: DONE };
  });
  await newOwner(t, { size: { width: 1440, height: 900 }, model }, async ({ page, origin, ask, shot, stored }) => {
    const answers = (n: number) => page.waitForFunction(([words, n]) => [...document.querySelectorAll<HTMLElement>(".msg[data-mk] .md")].filter((e) => e.offsetParent && e.innerText.trim() === words).length === n, [DONE, n] as const);
    const held = async () => (await ask<{ items: { name: string; handle: string; scope: string }[] }>("vault.items.list", { q: "GitHub token" })).items;
    const nowhere = async (key: string, where: string): Promise<void> => {
      assert.deepEqual(stored(key), [], `${where}: a file of the company holds the key`);
      assert.equal(told.join().includes(key), false, `${where}: the agent was told the key`);
      assert.equal((await page.content()).includes(key), false, `${where}: the page still shows the key`);
      const own = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
      assert.equal(own.includes(key), false, `${where}: the browser keeps the key`);
    };

    await page.goto(`${origin}/v2`);
    await page.locator(".x7-field").fill(`use ${FIRST} for the site`);
    await page.locator("[data-act=send]").filter({ visible: true }).first().click();
    await answers(1);
    const [one] = await held();
    assert.ok(one, "the key is in the Vault");
    assert.equal(one.scope, "mine");
    await page.getByText(one.handle).first().waitFor();
    await shot("pasted-home");
    await nowhere(FIRST, "Home");
    assert.ok(told.join().includes(one.handle), "the agent was given the name");

    const box = page.locator("#rm-field").filter({ visible: true });
    await box.fill(`and ${SECOND} for the shop`);
    await box.press("Enter");
    await answers(2);
    const two = (await held()).find((i) => i.handle !== one.handle);
    assert.ok(two, "the second key is in the Vault too");
    await page.getByText(two.handle).first().waitFor();
    await shot("pasted-chat");
    await nowhere(SECOND, "the chat");

    await page.reload();
    await page.getByText(two.handle).first().waitFor();
    await nowhere(FIRST, "after a reload");
    await nowhere(SECOND, "after a reload");

    // the other doors a person's words come in by: a new chat with its first message and title, and a side question
    const agentId = (await ask<{ agents: { agentId: string }[] }>("agents.list", {})).agents[0]!.agentId;
    const words = `keep ${THIRD} for later`;
    const { thread } = await ask<{ thread: { threadId: string; title: string } }>("chat.start", { kind: "chat", agentIds: [agentId], first: words, title: words, idempotencyKey: "pasted-first" });
    const three = (await held()).find((i) => i.handle !== one.handle && i.handle !== two.handle);
    assert.ok(three, "the key of the first message is in the Vault");
    assert.equal(thread.title, `keep ${three.handle} for later`);
    await ask("chat.aside", { threadId: thread.threadId, question: `is ${FOURTH} still good?`, idempotencyKey: "pasted-aside" });
    assert.equal((await held()).length, 4, "the key of the side question is in the Vault");
    const until = Date.now() + 20_000;
    while (!told.some((x) => x.includes("still good?")) && Date.now() < until) await page.waitForTimeout(100);
    assert.ok(told.some((x) => x.includes("still good?")), "the agent was asked the side question");
    await nowhere(THIRD, "a new chat");
    await nowhere(FOURTH, "a side question");
  });
});
