// The jobs behind "More" done to the end on the old page: start in a /v2 window, press More and its line,
// do the job with the old page's own buttons, check it through the API, and press "Back to Vyre 2.0".
// The two mail jobs are in v2-more-jobs-mail.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { session } from "../apps/app/tests/viewers-harness.test.ts";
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
  const s = await session(t);
  if (!s) return;
  const { page, web } = s;
  try {
    let agentId = "";
    for (let i = 0; i < 100 && !agentId; i++) {
      const a = (await s.call("agents.list", {})).agents[0];
      agentId = a?.id ?? a?.agentId ?? "";
      if (!agentId) await page.waitForTimeout(100);
    }

    // a chat on its own, and a channel there is to join: one made and then left
    const solo = async (key: string): Promise<string> => (await s.call("chat.start", { kind: "chat", agentIds: [agentId], title: "Solo chat", idempotencyKey: key })).thread.threadId;
    const open = (await s.call("channels.create", { name: "harbour-news", visibility: "public", idempotencyKey: "news" })).channel;
    await s.call("channels.leave", { channelId: open.channelId });
    const named = async (name: string): Promise<{ mainThreadId: string; visibility: string; members: unknown[] } | undefined> => (await s.call("channels.list", {})).channels.find((c: { name: string }) => c.name === name);

    for (const [wide, width, height] of [["computer", 1440, 900], ["phone", 420, 800]] as const) {
      const phone = wide === "phone";
      const menu = phone ? 'button[data-a="chatmenu"]' : 'button[data-act="cmopen"]';
      const press = (a: string): string => (phone ? `button[data-a="${a}"]` : `button[data-act="${a}"]`);
      const field = phone ? 'input[data-in="cmname"]' : "#rm-cmname";
      await job(t, page, `make a channel from the chat menu on the ${wide}`, async () => {
        await page.setViewportSize({ width, height });
        await page.goto(`${web.origin}/v2/c/${await solo(`mk-${wide}`)}`);
        await page.locator(menu).click({ timeout: 20_000 });
        await page.locator(press("cmjoin")).click({ timeout: 5_000 });
        await page.locator(press("cmnew")).click({ timeout: 10_000 });
        await page.locator(field).pressSequentially(`Rivera ${wide}`);
        await page.locator(`${press("cmvis")}[data-k="invite"]`).click({ timeout: 5_000 });
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme });
          await page.screenshot({ path: `${SHOTS}/channel-new-${wide}-${colorScheme}.png` });
        }
        await page.locator(press("cmcreate")).click({ timeout: 5_000 });
        const made = await until(async () => (await named(`rivera-${wide}`)) ?? null, "the channel is made");
        assert.equal(made.visibility, "invite");
        await page.waitForURL((u: URL) => u.pathname.includes(made.mainThreadId), { timeout: 10_000 });
        await page.getByText(`rivera-${wide}`, { exact: true }).first().waitFor({ timeout: 10_000 });
        await page.screenshot({ path: `${SHOTS}/channel-made-${wide}.png` });
      });
      await job(t, page, `join a channel from the chat menu on the ${wide}`, async () => {
        await page.goto(`${web.origin}/v2/c/${await solo(`jn-${wide}`)}`);
        await page.locator(menu).click({ timeout: 20_000 });
        await page.locator(press("cmjoin")).click({ timeout: 5_000 });
        const line = page.locator(`${press("cmchan")}[data-id="${open.channelId}"]`);
        await line.waitFor({ timeout: 10_000 });
        await page.screenshot({ path: `${SHOTS}/channel-list-${wide}.png` });
        await line.click();
        await page.waitForURL((u: URL) => u.pathname.includes(open.mainThreadId), { timeout: 10_000 });
        assert.ok((await named("harbour-news"))!.members.length > 0, "joined");
        await s.call("channels.leave", { channelId: open.channelId });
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
      const started = await behindMore(page, web.origin, `/v2/p/${made.projectId}`, "Archive, or add people");
      // The project page has no Rename of its own: Share is its door to the project's record.
      // Share shows once the page has read the person's role, so a menu opened sooner is closed and opened again.
      const share = page.getByRole("menuitem", { name: /^Share/ });
      await page.getByTestId("project-menu").waitFor({ timeout: 15_000 });
      await until(async () => {
        await page.getByTestId("project-menu").click();
        if (await share.waitFor({ timeout: 1_000 }).then(() => true, () => false)) return true;
        await page.keyboard.press("Escape");
        return null;
      }, "Share in the project menu");
      await share.click({ timeout: 5_000 });
      await page.getByTestId("title").click({ timeout: 8_000 });
      const field = page.getByRole("textbox", { name: "Title" });
      await field.fill("Harbour renewal 2027", { timeout: 5_000 });
      await field.press("Enter");
      await until(async () => (JSON.stringify(await s.call("projects.get", { projectId: made.projectId })).includes("Harbour renewal 2027") ? true : null), "the project has its new name");
      await backTo(page, started);
    });

    await job(t, page, "export records", async () => {
      await s.call("records.create", { type: "contact", fields: { name: "Andrea Lindahl" }, idempotencyKey: "r" });
      const before = new Set((await s.call("files.recent", {})).files.map((f: FileRow) => f.id ?? f.fileId));
      const started = await behindMore(page, web.origin, "/v2/w/data", "Delete records or export");
      await page.getByTestId("records-export-btn").click({ timeout: 15_000 });
      await page.getByTestId("records-export-note").filter({ hasText: "Exported to Files" }).waitFor({ timeout: 15_000 });
      const fileId = await until(async () => {
        const f = (await s.call("files.recent", {})).files.find((x: FileRow) => !before.has(x.id ?? x.fileId));
        return f ? (f.id ?? f.fileId) : null;
      }, "a new file in Files");
      assert.match((await s.call("files.read", { fileId, as: "text" })).text, /Andrea Lindahl/);
      await backTo(page, started);
    });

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
