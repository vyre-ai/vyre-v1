// A person renames a computer on the Compute Manager page, then asks an agent about it by the old name and has the agent rename it again, on a real server.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedModel, waitFor } from "./support/eco-live.ts";
import { newOwner } from "./walk-kit.ts";

interface Machine { machineId?: string; id?: string; name?: string; nickname?: string; formerly?: string[] }

test("a computer is renamed on its page and an agent finds it by its old name and renames it when asked", { timeout: 170_000 }, async (t) => {
  const told: string[] = [];
  let first = "";
  let id = "";
  const model = scriptedModel(async function* (input, run) {
    const said = input.trigger?.body ?? "";
    if (/where is/.test(said)) {
      yield* run("tool_search", { query: "select:machines_list,machines_set" });
      const r = yield* run("machines_list", {});
      told.push(JSON.stringify(r));
      const all = (r as { content?: { data?: { machines?: Machine[] } } }).content?.data?.machines ?? [];
      const m = all.find((x) => x.formerly?.includes(first));
      yield { type: "text", text: m ? `${first} is now called ${m.nickname ?? m.name}.` : "I cannot find it." };
    } else if (/call it Back office/.test(said)) {
      yield* run("tool_search", { query: "select:machines_list,machines_set" });
      const r = yield* run("machines_set", { machineId: id, nickname: "Back office" });
      told.push(JSON.stringify(r));
      yield { type: "text", text: r.ok ? "Done. It is called Back office." : "That did not work." };
    }
  });
  await newOwner(t, { size: { width: 1440, height: 900 }, model }, async ({ page, origin, ask, shot, daemon }) => {
    const list = async () => (await ask<{ machines: Machine[] }>("machines.list", {})).machines;
    const why = async (e: unknown): Promise<never> => { await shot("failed"); return assert.fail(`told: ${told.join(" | ")}. on screen: ${(await page.locator("body").innerText()).slice(0, 900)}. ${String(e)}`); };
    // the owner's own computer, as a report over its link leaves it
    await list();
    const owner = String((daemon.db!.all("SELECT person_id FROM identity_accounts WHERE username = 'olivia'") as { person_id: string }[])[0]?.person_id);
    daemon.db!.run("INSERT INTO machines_machine (machine_id, kind, name, owner_id, first_seen) VALUES ('dev_olivia_mac', 'computer', 'Olivia''s Mac', ?, ?)", owner, Date.now());
    await page.goto(`${origin}/v2/computers`);
    const open = async (called: string): Promise<void> => {
      await page.getByText(/not connected/).first().or(page.getByText(called).first()).first().waitFor();
      if (await page.locator("[data-k=fold][aria-expanded=false]").count()) await page.locator("[data-k=fold]").click();
      await page.getByText(called).first().click();
    };
    await open("Olivia's Mac").catch(why);
    await page.locator("[data-k=rename]").waitFor().catch(why);
    first = "Olivia's Mac";
    id = "dev_olivia_mac";
    await shot("computers-before");
    await page.getByRole("button", { name: "Add a computer" }).first().click();
    await page.getByText(/Any Linux computer|Add a computer|workspace needs a license|Add a server/).first().waitFor().catch(why);
    await shot("computers-add");
    await page.goto(`${origin}/v2/computers`);
    await open("Olivia's Mac").catch(why);
    await page.locator("[data-k=rename]").waitFor().catch(why);
    await page.locator("[data-k=rename]").click();
    await page.locator("[data-k=name]").fill("Front desk");
    await shot("computers-naming");
    await page.locator("[data-k=save]").click();
    await page.locator("[data-k=rename]").waitFor().catch(why);
    await waitFor(async () => (await list()).some((m) => m.nickname === "Front desk") || null, 20_000).catch(why);
    await page.getByText("Front desk").first().waitFor().catch(why);
    await shot("computers-renamed");

    const dex = (await ask<{ agent: { agentId: string } }>("agents.create", { name: "Dex", role: "You help.", idempotencyKey: "pc-dex" })).agent.agentId;
    const thread = (await ask<{ thread: { threadId: string } }>("chat.start", { kind: "chat", agentIds: [dex], idempotencyKey: "pc-chat" })).thread.threadId;
    const say = (body: string, k: string) => ask("chat.post", { threadId: thread, body, mentions: [{ kind: "agent", id: dex }], idempotencyKey: k });
    await page.goto(`${origin}/v2/c/${thread}`);
    await say(`where is ${first}?`, "pc-1");
    await page.getByText("is now called Front desk").first().waitFor().catch(why);
    await shot("computers-old-name");
    await say("call it Back office", "pc-2");
    await page.getByText("It is called Back office").first().waitFor().catch(why);
    await shot("computers-agent-renamed");
    assert.ok((await list()).some((m) => m.nickname === "Back office"), told.join(" | "));
    await page.goto(`${origin}/v2/computers`);
    await open("Back office").catch(why);
    await shot("computers-after");
  });
});
