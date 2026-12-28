// An agent does two things for its owner in the 2.0 chat, on a real server: it puts a teammate on the owner's Claude account, which asks the owner first, and it chooses where this chat runs.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedModel, waitFor } from "./support/eco-live.ts";
import { newOwner } from "./walk-kit.ts";

interface Account { id: string; handle?: string; connection: string; scope: string; itemName?: string; name?: string }
const YES = `.askc [data-answer="yes"]`;

test("an agent puts a teammate on the owner's account after a yes, and chooses where the chat runs", { timeout: 170_000 }, async (t) => {
  const told: string[] = [];
  let lab = "";
  const model = scriptedModel(async function* (input, run) {
    const said = input.trigger?.body ?? "";
    if (/put Lab on my account/.test(said)) {
      yield* run("tool_search", { query: "select:providers_list,agents_update" });
      const seen = yield* run("providers_list", {});
      told.push(JSON.stringify(seen));
      const mine = ((seen as { content?: { data?: { providers?: Account[] } } }).content?.data?.providers ?? []).find((p) => p.connection === "subscription");
      const r = yield* run("agents_update", { agentId: lab, patch: { accountPolicy: "key", accountKey: mine?.handle }, idempotencyKey: "aa-pay" });
      told.push(JSON.stringify(r));
      yield { type: "text", text: r.ok ? "Lab is on your account." : "I asked you first." };
    } else if (/run this on my computer/.test(said)) {
      yield* run("tool_search", { query: "select:engine_placement_options,engine_placement_set" });
      const o = yield* run("engine_placement_options", { threadId: thread });
      const r = yield* run("engine_placement_set", { threadId: thread, target: "device", idempotencyKey: "aa-place" });
      told.push(JSON.stringify(o), JSON.stringify(r));
      yield { type: "text", text: r.ok ? "This chat runs on your computer now." : "PLACE FAILED" };
    }
  });
  let thread = "";
  await newOwner(t, { size: { width: 1440, height: 900 }, model }, async ({ page, origin, ask, shot }) => {
    const make = async (name: string): Promise<string> => (await ask<{ agent: { agentId: string } }>("agents.create", { name, role: "You help.", idempotencyKey: `aa-${name}` })).agent.agentId;
    const dex = await make("Dex");
    lab = await make("Lab");
    thread = (await ask<{ thread: { threadId: string } }>("chat.start", { kind: "chat", agentIds: [dex], idempotencyKey: "aa-chat" })).thread.threadId;
    const pays = async () => (await ask<{ agent: { accountPolicy?: string; accountKey?: string } }>("agents.get", { agentId: lab })).agent;
    const say = (body: string, k: string) => ask("chat.post", { threadId: thread, body, mentions: [{ kind: "agent", id: dex }], idempotencyKey: k });
    const why = (e: unknown): never => assert.fail(`the agent was told: ${told.join(" | ")}. ${String(e)}`);

    await page.goto(`${origin}/v2/c/${thread}`);
    await say("put Lab on my account", "aa-1");
    await page.locator(YES).waitFor().catch(why);
    await shot("pays-ask");
    assert.match(await page.locator(".askc").innerText(), /account pays for Lab/);
    assert.notEqual((await pays()).accountPolicy, "key", "nothing changes before the yes");
    await page.locator(YES).click();
    const after = await waitFor(async () => { const a = await pays(); return a.accountPolicy === "key" ? a : null; }, 30_000).catch(why);
    const own = (await ask<{ providers: Account[] }>("providers.list", {})).providers.map((p) => p.handle);
    assert.ok(after.accountKey && own.includes(after.accountKey), "Lab is on an account of the owner");
    await shot("pays-done");

    await say("run this on my computer", "aa-2");
    await page.getByText("This chat runs on your computer now.").first().waitFor().catch(why);
    await shot("place-done");
    const at = await ask<{ pinned: boolean; effective: { target: string } }>("engine.placement.options", { threadId: thread });
    assert.deepEqual([at.pinned, at.effective.target], [true, "device"], JSON.stringify(at));
  });
});
