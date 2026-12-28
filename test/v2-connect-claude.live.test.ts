// An agent asks for the person's Claude account in the 2.0 chat, on a real server. The person pastes the setup token in the box, it becomes their own AI account, and the token is found nowhere afterwards.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedModel } from "./support/eco-live.ts";
import { newOwner } from "./walk-kit.ts";
import type { SeamFetch } from "../host/src/seams/index.ts";

const TOKEN = "sk-ant-oat01-walkFAKEtoken0123456789abcdef"; // secret-scan: fake
const API_KEY = "sk-ant-api03-walkFAKEkey0123456789abcdef"; // secret-scan: fake
const BOX = ".askc input[data-secret$=' setup_token']";

test("a Claude setup token is given in the chat and the agent goes on", { timeout: 170_000 }, async (t) => {
  const told: string[] = [];
  // the account the company began with goes away while the agent is at work, so the agent has to ask for a new one
  let signOut = (): Promise<unknown> => Promise.resolve();
  const model = scriptedModel(async function* (input, run) {
    const said = input.trigger?.body ?? "";
    told.push(said);
    if (/use my Claude/.test(said)) {
      await signOut();
      const r = yield* run("vault_connect", { service: "Claude", reason: "To put your team on your own account.", idempotencyKey: `cc-${Math.random()}` });
      told.push(JSON.stringify(r));
      yield { type: "text", text: r.ok ? "Paste your setup token in the box." : "FAILED" };
    } else if (/^Claude is connected/.test(said)) yield { type: "text", text: "Your Claude account is ready." };
  });
  // Claude, as the company sees it: it knows one token and is asked nowhere but at its own address
  const asked: string[] = [];
  const outside: SeamFetch = async (url, init) => {
    asked.push(url);
    const known = url.startsWith("https://api.anthropic.com/") && init?.headers?.["authorization"] === `Bearer ${TOKEN}`;
    const body = known ? "{}" : '{"error":{"message":"Invalid bearer token"}}';
    return { ok: known, status: known ? 200 : 401, headers: { get: () => null }, text: async () => body, json: async () => JSON.parse(body) as unknown } as Awaited<ReturnType<SeamFetch>>;
  };
  await newOwner(t, { size: { width: 1440, height: 900 }, model, outside }, async ({ page, origin, ask, shot, stored }) => {
    const agent = (await ask<{ agent: { agentId: string } }>("agents.create", { name: "Dex", role: "You help.", idempotencyKey: "cc-agent" })).agent.agentId;
    const threadId = (await ask<{ thread: { threadId: string } }>("chat.start", { kind: "chat", agentIds: [agent], idempotencyKey: "cc-chat" })).thread.threadId;
    const mine = async () =>
      (await ask<{ providers: { id: string; providerKey: string; connection: string; scope: string; state: string }[] }>("providers.list", {})).providers.filter((p) => p.connection === "subscription" && p.scope === "mine");
    signOut = async () => {
      for (const p of await mine()) await ask("providers.remove", { providerId: p.id, idempotencyKey: `cc-out-${p.id}` });
    };
    await page.goto(`${origin}/v2/c/${threadId}`);
    await ask("chat.post", { threadId, body: "use my Claude account", mentions: [{ kind: "agent", id: agent }], idempotencyKey: "cc-post" });

    await page.locator(BOX).waitFor().catch((e: unknown) => assert.fail(`no box. The agent was told: ${told.join(" | ")}. ${String(e)}`));
    assert.match(await page.locator(".askc").innerText(), /Connect Claude[\s\S]*sent only to api\.anthropic\.com/);
    await shot("claude-ask");
    await page.locator(BOX).fill(API_KEY);
    await page.locator('.askc [data-answer="yes"]').click();
    await page.locator('.askc [role="alert"]').waitFor();
    await shot("claude-wrong");
    assert.deepEqual(await mine(), [], "a key of another kind signs nobody in");
    assert.deepEqual(asked.filter((u) => u.includes("anthropic")), [], "and is sent nowhere");

    await page.locator(BOX).fill(TOKEN);
    await page.locator(BOX).press("Enter");
    await page.waitForFunction(() => !document.querySelector(".askc"));
    await page.getByText("Your Claude account is ready.").first().waitFor().catch((e: unknown) => assert.fail(`the agent did not go on. It was told: ${told.join(" | ")}. ${String(e)}`));
    await shot("claude-done");
    assert.deepEqual((await mine()).map((p) => [p.providerKey, p.state]), [["claude-code", "ok"]]);

    for (const secret of [TOKEN, API_KEY]) {
      assert.equal((await page.content()).includes(secret), false, "not on the page");
      assert.equal(told.join("\n").includes(secret), false, "the agent was not told");
      assert.deepEqual(stored(secret), [], "in no file of the company");
    }
  });
});
