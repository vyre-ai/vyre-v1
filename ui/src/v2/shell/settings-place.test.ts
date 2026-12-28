// An open page of Settings, or an open letter, has its own address, so a reload keeps it and Back closes it.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { t, withShell } from "./tests/shell-kit.ts";
import type { Harness } from "./tests/harness.ts";

after(() => closeBrowser());
const STUB = { reads: { "test.settings": true } };

const go = (h: Harness, place: string) => h.page.evaluate((p) => window.__shell.surface.update({ place: p } as never), place);
const last = async (h: Harness) => (await h.page.evaluate(() => window.__shell.actions.filter((a) => a["type"] === "history").map((a) => a["place"]))).at(-1);
const said = async (h: Harness) => (await h.page.evaluate(() => window.__shell.log)).filter((l) => l.startsWith("update settings"));

t("opening a page of Settings changes the address, and Back closes it", () =>
  withShell(async (h) => {
    await go(h, "w/settings");
    await h.page.waitForSelector('[data-stub="settings"]');
    await h.page.evaluate(() => window.__shell.ctxOf["settings"]?.onAction({ type: "page", id: "ai" }));
    assert.equal(await last(h), "w/settings/at/ai");
    const before = (await said(h)).length;
    await go(h, "w/settings"); // what the browser's Back does
    assert.ok((await said(h)).length > before, "the page is told to close");
    await h.page.evaluate(() => window.__shell.ctxOf["settings"]?.onAction({ type: "page", id: "ai" }));
    await h.page.evaluate(() => window.__shell.ctxOf["settings"]?.onAction({ type: "page", id: "home" }));
    assert.equal(await last(h), "w/settings");
  }, STUB));

t("a reload on a page of Settings tells Settings which page to open", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('[data-stub="settings"]');
      assert.match((await said(h)).join(" "), /id=ai/);
    },
    { place: "w/settings/at/ai", ...STUB },
  ));

t("AI accounts opens the account in the address, and another account from an open window", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('[data-stub="settings"]');
      const got = await h.page.evaluate(() => {
        const c = window.__shell.ctxOf["settings"];
        return { view: c?.view, id: c?.id, start: c?.start };
      });
      assert.deepEqual(got, { view: "home", id: "prv_key1", start: [] });
      await h.page.evaluate(() => window.__shell.ctxOf["settings"]?.onOpen({ kind: "settings", id: "ai", at: "prv_key2" }));
      assert.equal(await last(h), "w/settings/ai/at/prv_key2");
      assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("update settings id=prv_key2"));
      assert.equal((await h.page.evaluate(() => window.__shell.log)).filter((l) => l === "mount settings").length, 1, "the open window stays");
    },
    { place: "w/settings/ai/at/prv_key1", ...STUB },
  ));

t("a chat card opens Settings, AI accounts, on its account, from the chat window", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('[data-stub="tasks"]');
      await h.page.evaluate(() => window.__shell.ctxOf["tasks"]?.onOpen({ kind: "settings", id: "ai", at: "prv_key1" }));
      assert.equal(await last(h), "w/settings/ai/at/prv_key1");
      const got = await h.page.evaluate(() => {
        const c = window.__shell.ctxOf["settings"];
        return { view: c?.view, id: c?.id };
      });
      assert.deepEqual(got, { view: "home", id: "prv_key1" });
      assert.match((await h.page.textContent('[data-stub="settings"]')) ?? "", /settings prv_key1/);
    },
    { place: "w/tasks", ...STUB },
  ));

t("the AI accounts card without one account opens Settings, AI accounts, on the list", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('[data-stub="tasks"]');
      await h.page.evaluate(() => window.__shell.ctxOf["tasks"]?.onOpen({ kind: "settings", id: "ai" }));
      assert.equal(await last(h), "w/settings/ai");
      const got = await h.page.evaluate(() => window.__shell.ctxOf["settings"]?.id);
      assert.equal(got, "ai");
    },
    { place: "w/tasks", ...STUB },
  ));

test("Settings opens the page it is told, also before its data has arrived, and closes it again", async () => {
  const s = await openSurface("settings", { view: "home", now: "2026-12-17T09:00:00Z" });
  await s.page.evaluate("window.__v2.surface.update({ id: 'ai' })");
  await s.waitFor(".vs-panel");
  assert.equal(await s.page.getAttribute(".v2-settings", "data-page"), "ai");
  await s.page.evaluate("window.__v2.surface.update({ id: '' })");
  await s.page.waitForFunction("!document.querySelector('.vs-panel')");
  await s.close();
});

t("an open letter is part of the address, and closing it takes it out", () =>
  withShell(async (h) => {
    await go(h, "w/mail");
    await h.page.waitForSelector("[data-stub=mail]");
    const say = (steps: Array<{ id: string; name: string }>) => h.page.evaluate((s) => window.__shell.ctxOf["mail"]?.onAction({ type: "crumbs", steps: s }), steps);
    await say([{ id: "n1", name: "Contract" }]);
    assert.equal(await last(h), "w/mail/at/n1");
    await say([]);
    assert.equal(await last(h), "w/mail");
  }));

test("Mail opens the letter it is told, also before its letters have arrived, and closes it again", async () => {
  const s = await openSurface("mail", { view: "mail", now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".nr .rh");
  const id = (await s.page.getAttribute('.nr > button.rh:has-text("Contract for 40 seats")', "data-id"))!;
  await s.page.evaluate((i) => (window as unknown as { __v2: { surface: { update(c: object): void } } }).__v2.surface.update({ id: i }), id);
  await s.page.waitForSelector(".nr.open");
  await s.page.evaluate("window.__v2.surface.update({ id: '' })");
  await s.page.waitForFunction("!document.querySelector('.nr.open')");
  await s.close();
});
