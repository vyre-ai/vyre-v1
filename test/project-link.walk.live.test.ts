// An old link to a chat of a project opens it inside the project, beside the project's other chats; and the project's empty chat says who answers there, on a computer and on a phone.
// Real server, real browser; the setup is walk-kit.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { newOwner } from "./walk-kit.ts";

const DAY = 86_400_000;

test("an old chat link opens inside its project, and an empty project chat says who answers", { timeout: 170_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, ask, shot }) => {
    const project = async (title: string): Promise<string> => (await ask<{ projectId: string }>("projects.create", { type: "project", title, idempotencyKey: title })).projectId;
    const harbor = await project("Harbor repair"), calls = await project("Demo calls");
    const chat = async (projectId: string, title: string): Promise<string> =>
      (await ask<{ thread: { threadId: string } }>("threads.start", { kind: "chat", projectId, reach: "project", agentIds: [], title, idempotencyKey: title })).thread.threadId;
    const pier = await chat(harbor, "North pier"), list = await chat(calls, "Call list");
    const { agent: { agentId } } = await ask<{ agent: { agentId: string } }>("agents.create", { name: "Mira", idempotencyKey: "lead" });
    const names = (await ask<{ agents: { name: string }[] }>("agents.list", {})).agents.map((a) => a.name).filter((n) => n !== "Mira");
    await ask("goals.create", {
      title: "Demo calls", finish: { kind: "number", line: "10 demo calls are booked", target: 10, direction: "up", unit: "count", source: { kind: "manual" } },
      deadline: Date.now() + 14 * DAY, leadAgentId: agentId, projectId: calls,
      budget: {}, permissions: [], start: true, quiet: null, zone: "UTC", idempotencyKey: "goal",
    });
    const own = (text: string): boolean => names.some((n) => text.includes(n));

    for (const [name, width, height, empty] of [["computer", 1440, 900, ".rm-first"], ["phone", 390, 844, ".wempty"]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`${origin}/chat#screen=chats.conversation&threadId=${pier}`);
      await page.waitForURL(`**/v2/p/${harbor}/t/${pier}`);
      await page.getByText("North pier").first().waitFor();
      if (name === "computer") await page.locator(".rm-side").filter({ hasText: "North pier" }).waitFor();
      await shot(`old-link-${name}`);

      // on a phone the project's own address is its list of chats
      await page.goto(`${origin}/v2/p/${harbor}${name === "phone" ? `/t/${pier}` : ""}`);
      const line = page.locator(empty).filter({ hasText: "will answer" });
      await line.waitFor();
      assert.ok(own(await line.innerText()), `your own agent is named: ${await line.innerText()}`);
      await shot(`project-empty-${name}`);

      await page.goto(`${origin}/v2/p/${calls}${name === "phone" ? `/t/${list}` : ""}`);
      await line.waitFor();
      const said = await line.innerText();
      assert.ok(own(said) && !said.includes("Nobody leads"), said);
      if (name === "computer") assert.match(said, /Mira leads the goal, in the goal’s own chat\./);
      await shot(`goal-empty-${name}`);
    }

    // the project gets a lead after the chat was made: the phone names that lead, and it is the one who comes in
    const { project: { channelId } } = await ask<{ project: { channelId: string } }>("projects.get", { projectId: harbor });
    const { channel: { mainThreadId } } = await ask<{ channel: { mainThreadId: string } }>("channels.get", { channelId });
    await ask("threads.add_agent", { threadId: mainThreadId, agentId, mode: "lead" });
    await page.goto(`${origin}/v2/p/${harbor}/t/${pier}`);
    await page.reload();
    await page.locator(".wempty").filter({ hasText: "Mira will answer." }).waitFor();
    await shot("late-lead-phone");
    await ask("chat.post", { threadId: pier, body: "Is the north side done?", idempotencyKey: "first" });
    const { thread } = await ask<{ thread: { agents: { agentId: string; mode: string }[] } }>("threads.get", { threadId: pier });
    assert.deepEqual(thread.agents.map((x) => [x.agentId, x.mode]), [[agentId, "lead"]]);
  });
});
