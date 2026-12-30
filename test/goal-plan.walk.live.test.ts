// The owner opens a drafted goal from Home and reads its Plan: what Start allows, a new budget that keeps the limit on turns, and after Start what the goal does without asking.
// Real server, real browser; the setup is walk-kit.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { newOwner } from "./walk-kit.ts";

const LABEL = "Send email from the Lab template";
const DAY = 86_400_000;

test("the plan says what a goal does without asking, before Start and after it", { timeout: 170_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, ask, shot }) => {
    const { agents } = await ask<{ agents: { agentId: string }[] }>("agents.list", {});
    const { projectId } = await ask<{ projectId: string }>("projects.create", { type: "project", title: "Fill the Lab", idempotencyKey: "walk" });
    const { goal } = await ask<{ goal: { goalId?: string; id?: string } }>("goals.create", {
      title: "Fill the Lab", finish: { kind: "owner", line: "Every seat in the Lab is taken" }, deadline: Date.now() + 4 * DAY, leadAgentId: agents[0]!.agentId, projectId,
      budget: { spendMicros: 5_000_000, turns: 40 }, permissions: [{ act: "send", target: "mail.send", label: LABEL }], start: false, quiet: null, zone: "UTC", idempotencyKey: "goal",
    });
    const goalId = (goal.goalId ?? goal.id)!;
    await page.goto(`${origin}/v2`);
    await page.locator(".x7-panel").filter({ hasText: "Fill the Lab" }).waitFor();
    await shot("goal-0-home");
    await page.locator(".x7-panel .x7-pn").filter({ hasText: "Fill the Lab" }).click();
    await page.locator(".sg-pane").filter({ hasText: "Fill the Lab" }).first().waitFor();
    await shot("goal-0-project");
    await page.locator(".x7-crumb[data-act=overview]").first().click();

    // a picture only after the change of light, dark or width has finished moving
    const still = async (): Promise<void> => {
      // the page hears of the change a moment later, and only then its colours start to move
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
    };
    const pane = page.locator(".g-pane");
    await pane.locator(".g-drafted").filter({ hasText: `Start also allows this without asking: Send an email, to anyone, noted as "${LABEL}".` }).waitFor();
    await pane.getByRole("tab", { name: "Plan" }).click();
    await pane.getByText("Approvals", { exact: true }).click();
    await pane.getByText("Allowed once it starts").waitFor();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await still();
      await shot(`goal-1-draft-${colorScheme}`);
    }

    await pane.getByText("Budget", { exact: true }).click();
    await pane.getByRole("button", { name: "Change the budget" }).click();
    await pane.locator("[data-bud=money]").fill("9");
    await pane.locator("[data-bud=money]").press("Enter");
    await pane.getByRole("button", { name: "Change the budget" }).filter({ hasText: "$9" }).waitFor();
    assert.deepEqual((await ask<{ goal: { budget: unknown } }>("goals.get", { goalId })).goal.budget, { spendMicros: 9_000_000, turns: 40 });

    await pane.locator("[data-ga=start]").click();
    await pane.getByText("Allowed without asking").waitFor();
    assert.equal(await pane.locator(".g-drafted").count(), 0);
    for (const [colorScheme, width] of [["dark", 1440], ["light", 1440], ["light", 1000], ["light", 420]] as const) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await still();
      await shot(`goal-2-started-${colorScheme}-${width}`);
      // the goal runs, so its chat beside it has a Pause button too: the name in its top line must still show whole
      if (width === 1440) assert.ok(await page.evaluate(() => [...document.querySelectorAll(".x7-roomv .x7-crumb")].some((e) => e.clientWidth > 0 && e.scrollWidth <= e.clientWidth)), "the name of the chat shows whole");
    }
  });
});
