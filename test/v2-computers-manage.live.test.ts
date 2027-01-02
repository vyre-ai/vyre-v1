// A person asks an agent to keep an agent on a computer and to stop new work there; the agent does both and the Compute Manager page shows it, on a real server.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedModel, waitFor } from "./support/eco-live.ts";
import { newOwner } from "./walk-kit.ts";

interface Machine { machineId?: string; name?: string; nickname?: string; draining?: boolean; pinned?: { agentId: string }[] }

test("an agent keeps itself on a computer and stops new work there when asked, and the page shows it", { timeout: 170_000 }, async (t) => {
  const told: string[] = [];
  let dex = "";
  const id = "dev_olivia_mac";
  const model = scriptedModel(async function* (input, run) {
    const said = input.trigger?.body ?? "";
    if (/stay on/.test(said)) {
      yield* run("tool_search", { query: "select:machines_list,machines_set" });
      const r = yield* run("machines_set", { machineId: id, pinAgent: { agentId: dex, pinned: true } });
      told.push(JSON.stringify(r));
      yield { type: "text", text: r.ok ? "Done. My work stays on that computer." : "That did not work." };
    } else if (/no new work/.test(said)) {
      yield* run("tool_search", { query: "select:machines_list,machines_set" });
      const r = yield* run("machines_set", { machineId: id, drain: true });
      told.push(JSON.stringify(r));
      yield { type: "text", text: r.ok ? "Done. New work does not go there now." : "That did not work." };
    }
  });
  await newOwner(t, { size: { width: 1440, height: 900 }, model }, async ({ page, origin, ask, shot, daemon }) => {
    const mine = async () => (await ask<{ machines: Machine[] }>("machines.list", {})).machines.find((m) => m.machineId === id);
    const why = async (e: unknown): Promise<never> => { await shot("failed"); return assert.fail(`told: ${told.join(" | ")}. on screen: ${(await page.locator("body").innerText()).slice(0, 900)}. ${String(e)}`); };
    await mine();
    const owner = String((daemon.db!.all("SELECT person_id FROM identity_accounts WHERE username = \x27olivia\x27") as { person_id: string }[])[0]?.person_id);
    daemon.db!.run("INSERT INTO machines_machine (machine_id, kind, name, owner_id, first_seen) VALUES (\x27dev_olivia_mac\x27, \x27computer\x27, \x27Olivia Mac\x27, ?, ?)", owner, Date.now());
    dex = (await ask<{ agent: { agentId: string } }>("agents.create", { name: "Dex", role: "You help.", idempotencyKey: "pm-dex" })).agent.agentId;
    const thread = (await ask<{ thread: { threadId: string } }>("chat.start", { kind: "chat", agentIds: [dex], idempotencyKey: "pm-chat" })).thread.threadId;
    const say = (body: string, k: string) => ask("chat.post", { threadId: thread, body, mentions: [{ kind: "agent", id: dex }], idempotencyKey: k });
    await page.goto(`${origin}/v2/c/${thread}`);
    await say("stay on Olivia Mac for your work", "pm-1");
    await page.getByText("My work stays on that computer").first().waitFor().catch(why);
    await say("send no new work to Olivia Mac", "pm-2");
    await page.getByText("New work does not go there now").first().waitFor().catch(why);
    await shot("manage-agent-did-it");
    await waitFor(async () => { const m = await mine(); return (m?.draining && m.pinned?.some((p) => p.agentId === dex)) || null; }, 20_000).catch(why);
    await page.goto(`${origin}/v2/computers`);
    await page.getByText(/not connected/).first().or(page.getByText("Olivia Mac").first()).first().waitFor().catch(why);
    if (await page.locator("[data-k=fold][aria-expanded=false]").count()) await page.locator("[data-k=fold]").click();
    await page.getByText("Olivia Mac").first().click();
    await page.waitForTimeout(3000);
    await shot("manage-page");
    const text = await page.locator("body").innerText();
    assert.match(text, /it takes no new work/, told.join(" | "));
    assert.match(text, /an agent works only there/, told.join(" | "));
  });
});
