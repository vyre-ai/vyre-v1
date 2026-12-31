// The jobs behind "More" done to the end on the old page: start in a /v2 window, press More and its line,
// do the job with the old page's own buttons, check it through the API, and press "Back to Vyre 2.0".
// The two mail jobs are in v2-more-jobs-mail.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { session } from "../apps/app/tests/viewers-harness.test.ts";
import { ownAgent } from "../apps/app/tests/real-app-harness.test.ts";
import { until } from "./support/mail-world.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

const SHOTS = process.env["VYRE_VIEWER_SHOTS"] ?? "/tmp/v2jobs-shots";
const SEEN = `[...document.querySelectorAll('[data-testid],button,[role=menuitem]')].filter(e=>e.getBoundingClientRect().width>0).map(e=>(e.getAttribute('data-testid')||e.tagName.toLowerCase())+'='+(e.getAttribute('aria-label')||e.innerText||'').replace(/\\s+/g,' ').slice(0,40)).filter(x=>!/^(title-|nav-|rail|space-)/.test(x)).join('; ')`;

type FileRow = { id?: string; fileId?: string };

/** One job: a failure carries a screenshot path and what was on the screen. */
async function job(t: test.TestContext, page: Page, name: string, run: () => Promise<void>): Promise<void> {
  await t.test(name, async () => {
    try {
      await run();
    } catch (e) {
      const shot = `${SHOTS}/${name.replace(/\W+/g, "-")}.png`;
      await page.screenshot({ path: shot }).catch((x: unknown) => console.log(`no screenshot: ${String(x)}`));
      const seen = String(await page.evaluate(SEEN).catch(() => "")).slice(0, 2500);
      console.log(`FAILED ${name}: ${(e as Error).message.slice(0, 700)}\nshot: ${shot}\nat: ${page.url()}\nsaw: ${seen}`);
      throw new Error(`${(e as Error).message.slice(0, 700)}\nshot: ${shot}\nat: ${page.url()}\nsaw: ${seen}`);
    }
  });
}

const where = (page: Page): string => { const u = new URL(page.url()); return u.pathname + u.search; };

/** Open the /v2 window, press More and its line, and wait for the old page. Answers where we started. */
async function behindMore(page: Page, origin: string, path: string, line: string): Promise<string> {
  await page.goto(origin + path);
  await page.locator('button[data-act="more"]').last().click({ timeout: 20_000 });
  const started = where(page);
  await page.getByRole("menuitem", { name: line, exact: true }).click({ timeout: 5_000 });
  await page.getByTestId("back-to-vyre").waitFor({ timeout: 15_000 });
  return started;
}

async function backTo(page: Page, started: string): Promise<void> {
  await page.getByTestId("back-to-vyre").click({ timeout: 5_000 });
  await page.waitForURL((u: URL) => u.pathname + u.search === started, { timeout: 10_000 });
  await page.locator('button[data-act="more"]').last().waitFor({ timeout: 15_000 });
}

test("jobs behind More: delete a chat, rename a project, export records, change an automation step", { timeout: 240_000 }, async (t) => {
  const s = await session(t).catch((e) => { console.log("BODYFAIL " + String(e.stack).slice(0, 900)); throw e; });
  if (!s) return;
  const { page, web } = s;
  try {
    const { agentId } = await ownAgent(s.call);

    // channels are gone: the chat's own menu has its other lines, and none that makes or joins one
    const solo = async (key: string): Promise<string> => (await s.call("chat.start", { kind: "chat", agentIds: [agentId], title: "Solo chat", idempotencyKey: key })).thread.threadId;
    for (const [wide, width, height] of [["computer", 1440, 900], ["phone", 420, 800]] as const) {
      const phone = wide === "phone";
      await job(t, page, `the chat menu offers no channel on the ${wide}`, async () => {
        await page.setViewportSize({ width, height });
        await page.goto(`${web.origin}/v2/c/${await solo(`mk-${wide}`)}`);
        await page.locator(phone ? 'button[data-a="chatmenu"]' : 'button[data-act="cmopen"]').click({ timeout: 20_000 });
        await page.getByRole("button", { name: "Delete chat" }).waitFor({ timeout: 5_000 });
        const lines = await page.getByRole("button").allInnerTexts();
        assert.deepEqual(lines.filter((l: string) => /channel/i.test(l)), [], "no line about a channel");
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });

    await job(t, page, "delete a chat", async () => {
      const id = (await s.call("chat.start", { kind: "chat", agentIds: [agentId], title: "Harbour renewal chat", idempotencyKey: "c" })).thread.threadId;
      assert.ok(JSON.stringify(await s.call("threads.list", {})).includes(id), "the new chat is listed");
      // the chat's own menu does this now: a chat has no More button
      await page.goto(`${web.origin}/v2/c/${id}`);
      await page.locator('button[data-act="cmopen"]').click({ timeout: 20_000 });
      await page.locator('button[data-act="cmact"][data-k="delete"]').click({ timeout: 5_000 });
      await page.getByText("Delete this chat?").waitFor({ timeout: 5_000 });
      await page.locator('button[data-act="cmyes"]').click({ timeout: 5_000 });
      await until(async () => (JSON.stringify(await s.call("threads.list", {})).includes(id) ? null : true), "the chat leaves the list");
    });

    await job(t, page, "rename a project", async () => {
      const made = await s.call("projects.create", { type: "project", title: "Harbour renewal project", idempotencyKey: "p" });
      // the chat's own menu does this: no old page is opened
      await page.goto(`${web.origin}/v2/p/${made.projectId}`);
      await page.locator('button[data-act="cmopen"]').click({ timeout: 20_000 });
      await page.locator('button[data-act="cmact"][data-k="renameproject"]').click({ timeout: 8_000 });
      const field = page.locator("#rm-cmname");
      assert.equal(await field.inputValue(), "Harbour renewal project", "the field starts with the project's name");
      await field.fill("Harbour renewal 2027", { timeout: 5_000 });
      await field.press("Enter");
      await until(async () => (JSON.stringify(await s.call("projects.get", { projectId: made.projectId })).includes("Harbour renewal 2027") ? true : null), "the project has its new name");
      await page.getByText("Project renamed.").waitFor({ timeout: 5_000 });
      await until(async () => (JSON.stringify(await s.call("threads.list", {})).includes('"Harbour renewal project"') ? null : true), "no chat is left with the old name");
    });

    for (const [wide, width, height] of [["computer", 1440, 900], ["phone", 420, 800]] as const) {
      await job(t, page, `export and delete records on the new Data page, on the ${wide}`, async () => {
        await page.setViewportSize({ width, height });
        const name = `Andrea Lindahl ${wide}`;
        const { record } = await s.call("records.create", { type: "contact", fields: { name }, idempotencyKey: `r-${wide}` });
        const before = new Set((await s.call("files.recent", {})).files.map((f: FileRow) => f.id ?? f.fileId));
        await page.goto(`${web.origin}/v2/w/data/contact`);
        await page.locator('[data-a="export"]').click({ timeout: 20_000 });
        await page.getByText("as a CSV file in Files").waitFor({ timeout: 15_000 });
        const fileId = await until(async () => {
          const f = (await s.call("files.recent", {})).files.find((x: FileRow) => !before.has(x.id ?? x.fileId));
          return f ? (f.id ?? f.fileId) : null;
        }, "a new file in Files");
        assert.match((await s.call("files.read", { fileId, as: "text" })).text, new RegExp(name));

        const there = async (): Promise<boolean> => JSON.stringify(await s.call("records.query", { type: "contact", limit: 100 })).includes(record.id);
        await page.getByRole("checkbox", { name: `Select ${name}` }).click({ timeout: 10_000 });
        await page.locator('[data-a="bdel"]').click();
        await page.locator('[data-a="bdelok"]').click();
        await page.getByText("Deleted 1 contact.").waitFor({ timeout: 15_000 });
        await until(async () => ((await there()) ? null : true), "the record is gone on the server");
        await page.locator('[data-a="bback"]').click();
        await page.getByText("Brought back 1 contact.").waitFor({ timeout: 15_000 });
        assert.ok(await there(), "Undo brought it back on the server");
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    await job(t, page, "change an automation step and save", async () => {
      const definition = { triggers: [{ key: "manual" }], nodes: [{ id: "n1", key: "records.find", input: { type: "contact" }, next: ["n2"] }, { id: "n2", key: "stop", input: { outcome: "failed", message: "old words" } }] };
      const automationId = (await s.call("automations.create", { name: "Harbour digest", idempotencyKey: "a", definition })).automation.id;
      const started = await behindMore(page, web.origin, `/v2/w/loop/${automationId}`, "Change steps or retry a run");
      await page.getByTestId("sv-step-n2").click({ timeout: 15_000 });
      await page.getByTestId("field-message").fill("new words");
      await page.getByTestId("close-inspector").click({ timeout: 5_000 });
      await until(async () => (JSON.stringify(await s.call("automations.get", { automationId })).includes("new words") ? true : null), "the step is saved with new words");
      await backTo(page, started);
    });
  } finally {
    await s.close();
  }
});
