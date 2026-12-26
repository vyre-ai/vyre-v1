// A stuck goal is answered on its own page: the owner reads why, and each of the two buttons really closes the question on the server.
// Real server, real browser; the setup is walk-kit.ts.
import assert from "node:assert/strict";
import test from "node:test";
import type { CapMap } from "../generated/types.ts";
import { newOwner } from "./walk-kit.ts";

type Tasks = CapMap["tasks.list"]["out"];

test("the owner answers a stuck goal on its own page", { timeout: 170_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, ask, shot }) => {
    const { agents } = await ask<{ agents: { agentId: string }[] }>("agents.list", {});
    for (const [key, label] of [["resolved", "Done, continue"], ["cannot", "Can't do this"]] as const) {
      const title = `Count the seats, ${key}`;
      const { projectId } = await ask<{ projectId: string }>("projects.create", { type: "project", title, idempotencyKey: `project-${key}` });
      const { goal } = await ask<{ goal: { id: string } }>("goals.create", {
        title, finish: { kind: "owner", line: "Every seat is counted" }, deadline: Date.now() + 4 * 86_400_000, leadAgentId: agents[0]!.agentId, projectId,
        budget: {}, permissions: [], start: true, quiet: null, zone: "UTC", idempotencyKey: `goal-${key}`,
      });
      await ask("goals.mark_stuck", { goalId: goal.id, reason: "The calendar stopped answering", options: ["Sign in again", "Count by hand"], idempotencyKey: `stuck-${key}` });
      // this owner has no AI account, so the agent's first check-in can not run: the question must outlive that too
      const heldBy = Date.now() + 30_000;
      const lines = async () => (await ask<CapMap["goals.get"]["out"]>("goals.get", { goalId: goal.id })).activity.map((a) => a.text);
      while (!(await lines()).some((l) => l.includes("could not check in"))) assert.ok(Date.now() < heldBy, "the check-in is held");
      const question = async () => (await ask<Tasks>("tasks.list", { scope: "mine", sourceId: goal.id, kinds: ["unblock"], includeSnoozed: true })).tasks.filter((x) => x.state !== "done" && x.state !== "canceled");
      assert.equal((await question()).length, 1, "the server holds one open question");

      await page.goto(`${origin}/v2/w/goal/${goal.id}`);
      const card = page.locator(".g-stuck").filter({ hasText: "The calendar stopped answering" });
      await card.waitFor();
      assert.equal(await card.locator("[data-ga=answer]").count(), 2, "both answers stand on the page");
      if (key === "resolved") {
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme });
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
          await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
          await shot(`stuck-${colorScheme}`);
        }
      }
      await card.getByRole("button", { name: label }).click();
      await page.waitForFunction(() => !document.querySelector("[data-ga=answer]"));
      if (key === "resolved") await page.locator(".g-stuck").waitFor({ state: "detached" }); // the open page hears that the goal goes on, without a reload
      await shot(`stuck-after-${key}`);
      assert.deepEqual(await question(), [], `${label} closes the question on the server`);
    }
  });
});
