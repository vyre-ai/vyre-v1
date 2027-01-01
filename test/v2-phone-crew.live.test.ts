// A goal page on a phone says who can see its project, and its Add button adds an agent to it, in the real app with a real server.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "../apps/app/tests/viewers-harness.test.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

for (const scheme of ["light", "dark"] as const)
  test(`the phone goal page shows who is on the project and adds an agent (${scheme})`, { timeout: 150_000 }, async (t) => {
    const s = await session(t, { width: 390, height: 844 }, scheme);
    if (!s) return;
    const { page, web } = s;
    try {
      const project = await s.call("projects.create", { type: "project", title: "Website", idempotencyKey: "crew-1" });
      const pid = (project.projectId ?? project.project?.projectId) as string;
      const nora = await s.call("agents.create", { name: "Nora", idempotencyKey: "crew-2" });
      const lead = await s.call("agents.create", { name: "Miles", idempotencyKey: "crew-3" });
      const made = await s.call("goals.create", { title: "Ten calls booked", finish: { kind: "checklist", line: "Ten calls booked", items: [{ id: "a", text: "Ten calls" }] }, leadAgentId: lead.agentId ?? lead.agent?.agentId, deadline: Date.now() + 14 * 86_400_000, budget: { turns: 50 }, projectId: pid, idempotencyKey: "crew-4" });
      const goal = (made.goalId ?? made.goal?.id) as string;
      await page.goto(`${web.origin}/v2/w/goal/${goal}`);
      const who = page.locator(".g-crew-who");
      await who.waitFor({ timeout: 20_000 });
      assert.match(await who.innerText(), /Only you$/);
      await page.waitForTimeout(400);
      await s.shot(`phone-crew-1-page-${scheme}`);
      await page.locator(".g-crew-add").click();
      const sheet = page.locator(".g-crew-sheet");
      await sheet.waitFor({ timeout: 5_000 });
      await page.waitForTimeout(500);
      const box = (await sheet.boundingBox())!;
      assert.ok(Math.abs(box.y + box.height - 844) < 2, "the sheet sits at the bottom of the screen");
      await page.waitForTimeout(400);
      await s.shot(`phone-crew-2-sheet-${scheme}`);
      assert.match(await sheet.locator("li", { hasText: "Miles" }).innerText(), /Leads$/);
      assert.equal(await page.getByRole("button", { name: "Add Miles" }).count(), 0, "the lead is not offered");
      const id = (nora.agentId ?? nora.agent?.agentId) as string;
      await page.locator(`[data-ga=crew-add][data-k="${id}"]`).click();
      await page.locator(`[data-ga=crew-add][data-k="${id}"]`).waitFor({ state: "detached", timeout: 10_000 });
      await page.waitForTimeout(300);
      await s.shot(`phone-crew-3-added-${scheme}`);
      const members = (await s.call("projects.members.list", { projectId: pid })).members as { principal: string }[];
      assert.ok(members.some((m) => m.principal === id), "Nora is on the project");
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached", timeout: 5_000 });
      assert.deepEqual(s.errors, []);
    } finally {
      await s.close();
    }
  });
