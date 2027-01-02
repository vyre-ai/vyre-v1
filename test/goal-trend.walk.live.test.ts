// A goal with a number shows how it moves at the top of its own chat: no line at its first reading, the line once there are more.
// Real server, real browser; the setup is walk-kit.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel } from "./support/live.ts";

const DAY = 86_400_000;

test("the chat of a goal draws its readings as a line", { timeout: 170_000 }, async (t) => {
  // with an AI account, as a company that uses it has: the button under the box then names a model
  const model = scriptedModel(async function* () {
    yield { type: "text", text: "On it." };
  });
  await newOwner(t, { size: { width: 1440, height: 900 }, model }, async ({ page, origin, ask, shot }) => {
    const { agents } = await ask<{ agents: { agentId: string }[] }>("agents.list", {});
    const { projectId } = await ask<{ projectId: string }>("projects.create", { type: "project", title: "Demo calls", idempotencyKey: "project" });
    const { goal } = await ask<{ goal: { id: string } }>("goals.create", {
      title: "Demo calls", finish: { kind: "number", line: "10 demo calls are booked", target: 10, direction: "up", unit: "count", source: { kind: "manual" } },
      deadline: Date.now() + 14 * DAY, leadAgentId: agents[0]!.agentId, projectId,
      budget: {}, permissions: [], start: true, quiet: null, zone: "UTC", idempotencyKey: "goal",
    });
    const openChat = async (): Promise<void> => {
      await page.goto(`${origin}/v2`);
      await page.locator(".x7-panel .x7-pn").filter({ hasText: "Demo calls" }).click();
      await page.locator(".tw-cap .x7-capn").waitFor();
      await page.waitForFunction(() => !["", "Model"].includes(document.querySelector(".ai-btn .ai-name")?.textContent ?? ""));
    };
    await ask("goals.number.set", { goalId: goal.id, value: 0 });
    await openChat();
    assert.match((await page.locator(".tw-cap .x7-capn").textContent()) ?? "", /^0 of 10/);
    assert.equal(await page.locator(".tw-cap .x7-capsp").count(), 0, "one reading is not a line yet");
    await shot("goal-trend-one-reading");

    for (const [daysAgo, value] of [[6, 0], [4, 1], [2, 2]] as const) await ask("goals.number.set", { goalId: goal.id, value, at: Date.now() - daysAgo * DAY });
    await ask("goals.number.set", { goalId: goal.id, value: 3 });
    await openChat();
    const line = page.locator(".tw-cap .x7-capsp polyline");
    await line.waitFor();
    assert.match((await page.locator(".tw-cap .x7-capn").textContent()) ?? "", /^3 of 10/);
    const points = ((await line.getAttribute("points")) ?? "").trim().split(/\s+/).map((p) => Number(p.split(",")[1]));
    assert.ok(points.length >= 4, `every reading is on the line: ${points.join(" ")}`);
    assert.ok(points.at(-1)! < points[0]!, "the line goes up with the number");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
      await shot(`goal-trend-${colorScheme}`);
    }
  });
});
