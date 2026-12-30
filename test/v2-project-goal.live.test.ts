// A person gives a project a goal, in the real app: the project page offers it, the form adds it, it is there after a reload and the page stops offering. At computer and phone width, one light, one dark.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "../apps/app/tests/viewers-harness.test.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

// one of each width and each scheme: a case takes about half the file's 120 s on a busy box
for (const [width, scheme] of [[1440, "light"], [420, "dark"]] as const)
    test(`Add a goal from a project's page at ${width} (${scheme})`, { timeout: 110_000 }, async (t) => {
      const s = await session(t, { width, height: 900 }, scheme);
      if (!s) return;
      const { page, web } = s;
      try {
        const project = await s.call("projects.create", { type: "project", title: "Website", idempotencyKey: "apg-1" });
        const id = (project.projectId ?? project.project?.projectId) as string;
        const main = (project.mainThreadId ?? (await s.call("channels.get", { channelId: project.channelId })).channel.mainThreadId) as string;
        await s.call("chat.post", { threadId: main, body: "Hello from the main chat", idempotencyKey: "apg-2" });
        await page.goto(`${web.origin}/v2/p/${id}`);
        const offer = page.getByRole("button", { name: "Add a goal" });
        await offer.waitFor({ timeout: 20_000 });
        await s.shot(`goal-add-1-project-${width}-${scheme}`);
        await offer.click();
        const field = page.locator("input[data-gt]");
        await field.waitFor({ timeout: 15_000 });
        await s.shot(`goal-add-2-form-${width}-${scheme}`);
        await field.fill("Have the site live on Friday");
        await page.locator("form[data-newgoal] button[type=submit]").click();
        const there = page.getByText("Have the site live on Friday").first();
        await there.waitFor({ timeout: 15_000 });
        await s.shot(`goal-add-3-added-${width}-${scheme}`);
        await page.reload();
        await there.waitFor({ timeout: 20_000 });
        assert.equal((await s.call("goals.list", { scope: "project", projectId: id })).goals.length, 1);
        // back to the project: on a phone the goal opened its own page, which has a way back; a computer goes by the address
        if (width === 420) await page.getByRole("button", { name: "Back" }).last().click();
        else await page.goto(`${web.origin}/v2/p/${id}`);
        // the offer is read with the project, so once the project's own rows are drawn it would be there
        await page.getByText(width === 420 ? /replied|Stopped:/ : "Automations").first().waitFor({ timeout: 20_000 });
        await s.shot(`goal-add-4-project-after-${width}-${scheme}`);
        assert.equal(await offer.count(), 0, "a project with a goal is not offered another");
        // once that goal is over the project offers a new one, and the old one stays in reach
        const goalId = (await s.call("goals.list", { scope: "project", projectId: id })).goals[0].id as string;
        await s.call("goals.stop", { goalId, reason: "Not needed any more" });
        await page.goto(`${web.origin}/v2/p/${id}`);
        await offer.waitFor({ timeout: 20_000 });
        await offer.click();
        await page.getByText("The last goal is over.").waitFor({ timeout: 15_000 });
        await page.getByRole("button", { name: "See Have the site live on Friday" }).waitFor({ timeout: 5_000 });
        await s.shot(`goal-add-5-after-end-${width}-${scheme}`);
        assert.deepEqual(s.errors, []);
      } finally {
        await s.close();
      }
    });
