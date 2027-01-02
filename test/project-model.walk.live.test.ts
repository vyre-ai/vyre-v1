// A project nobody leads: the message box names the model your own agent will answer with before you write, and one you pick there is the one that answers.
// Real server, real browser, a stand-in for the AI; the setup is walk-kit.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { newOwner } from "./walk-kit.ts";
import { scriptedModel } from "./support/live.ts";

test("the model button in a new project chat names the model, and keeps the one picked before the first message", { timeout: 170_000 }, async (t) => {
  const model = scriptedModel(async function* () {
    yield { type: "text", text: "The north pier comes first." };
  });
  await newOwner(t, { size: { width: 1440, height: 900 }, model }, async ({ page, origin, ask, shot }) => {
    await ask("projects.create", { type: "project", title: "Harbor repair", idempotencyKey: "project" });
    await page.goto(`${origin}/v2`);
    await page.locator(".x7-panel .x7-pn").filter({ hasText: "Harbor repair" }).click();
    const button = page.locator(".ai-btn .ai-name");
    await page.locator("#rm-field").waitFor();
    await page.waitForFunction(() => !["", "Model"].includes(document.querySelector(".ai-btn .ai-name")?.textContent ?? ""));
    const first = (await button.textContent()) ?? "";
    await shot("project-model-before");

    await button.click();
    const other = page.locator('.rm-pop.ai [data-act=choose][data-kind=ai][aria-checked="false"]').first();
    const id = await other.getAttribute("data-id");
    const saved = page.waitForResponse((r) => /engine[./]set_model/.test(r.url()));
    await other.click();
    assert.equal((await saved).status(), 200, await (await saved).text());
    await page.waitForFunction((was) => ![was, "", "Model"].includes(document.querySelector(".ai-btn .ai-name")?.textContent ?? ""), first);
    const picked = (await button.textContent()) ?? "";
    await page.reload();
    await page.waitForFunction((want) => document.querySelector(".ai-btn .ai-name")?.textContent === want, picked);
    await shot("project-model-picked");

    await page.locator("#rm-field").fill("What comes first?");
    await page.locator("#rm-field").press("Enter");
    await page.getByText("The north pier comes first.").first().waitFor();
    assert.equal(await button.textContent(), picked);
    const { threads } = await ask<{ threads: { threadId: string }[] }>("threads.list_with_state", { state: "all" });
    const agents = (await Promise.all(threads.map((c) => ask<{ thread: { projectId?: string; agents: { mode: string; model?: string }[] } }>("threads.get", { threadId: c.threadId })))).filter((c) => c.thread.projectId).flatMap((c) => c.thread.agents);
    assert.deepEqual(agents.map((a) => [a.mode, a.model]), [["listen", id]], "one agent came in, as a listener, with the model that was picked");
    await shot("project-model-answered");
  });
});
