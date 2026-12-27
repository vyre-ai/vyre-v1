// @tsx
// The desktop app and a company's server on different versions, in the real app. A server on the app's own version holds a newer update: nothing is installed, and inside that company the person reads
// which Space it waits for. A server that is already older holds nothing (owner, 25 Dec), and inside that company the person reads why some things may not work. In another Space nothing is said.
// The company is a second address that serves the same world, the way it is for a person: the server on this computer comes with the app and holds nothing. Only its version is a stand-in here.
// Pictures go to shots-evidence/update-server. Needs Node 24, a Chromium and VYRE_APP_DIST.
import test from "node:test";
import assert from "node:assert/strict";
import { bootScreens, browserOrSkip, seat } from "./support/mail-browser.ts";
import type { Screens } from "./support/mail-browser.ts";
import { ownAgent } from "../apps/app/tests/real-app-harness.test.ts";
import { shoot } from "./support/chat-shots.ts";

const COMPANY = "https://acme.example";
const OUT = "shots-evidence/update-server";

type Page = import("playwright-core").Page;
type Asked = { __asked: string[] };

/** The app in a window at `origin`, signed in, with the desktop shell's update commands answered: this app is 98.0.0, and `update` is there or not. Acme's server says it runs `acme`. */
async function windowAt(s: Screens, origin: string, acme: () => string, update: () => boolean): Promise<Page> {
  const { ctx, page } = await seat(s, s.world.owner, "Owner");
  await ctx.exposeFunction("__update", update);
  await page.addInitScript(() => {
    const asked: string[] = [];
    const w = window as unknown as Asked & { __TAURI__: unknown; __update(): Promise<boolean> };
    w.__asked = asked;
    w.__TAURI__ = {
      core: {
        invoke: async (cmd: string) => {
          asked.push(cmd);
          // the stand-in answers the update commands and the start of the own Space only; an install never ends, as the real one ends in a restart
          if (cmd === "install_desktop_update") return new Promise(() => undefined);
          // the person's own Space on this computer is running: the app asks for it each time it opens there
          if (cmd === "ensure_personal_space") {
            const kept = JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin];
            return { address: location.origin, spaceId: kept.def.spaceId, claimUrl: null };
          }
          if (cmd !== "startup_update" && cmd !== "check_desktop_update") throw new Error(`not in this stand-in: ${cmd}`);
          const there = await w.__update();
          return { phase: there ? "available" : "none", current: "98.0.0", channel: "stable", version: there ? "99.0.0" : null, notes: null, checkedAt: Date.now() };
        },
      },
      event: { listen: () => Promise.resolve(() => undefined) },
    };
  });
  // Acme's address answers with this world: the app, its pages and its door, in every page of this window
  await ctx.route(`${COMPANY}/**`, async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/healthz")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, version: acme(), roles: ["space"], space: "spc_acme" }),
      });
    try {
      const response = await route.fetch({ url: s.web.origin + u.pathname + u.search, headers: { ...route.request().headers(), origin: s.web.origin }, maxRedirects: 0 });
      await route.fulfill({ response });
    } catch (e) {
      // a line that stays open, cut when the page goes on or the browser closes
      if (!/closed|disposed|aborted|handled|ended|timeout/i.test(String(e))) throw e;
    }
  });
  await page.addInitScript(
    ([address, own]) => {
      if (localStorage.getItem("vyre.spaces.v1")) return;
      const row = { address, name: "Acme", spaceId: "spc_acme", kind: "team", via: "app", usedAt: Date.now() };
      localStorage.setItem("vyre.spaces.v1", JSON.stringify({ spaces: [row] }));
      if (location.origin !== address) return;
      const mine = JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[own];
      const here = { ...mine, baseUrl: address, def: { ...mine.def, name: "Acme", address } };
      localStorage.setItem("vyre.session.v1", JSON.stringify({ sessions: { [address]: here } }));
    },
    [COMPANY, s.web.origin] as [string, string],
  );
  await page.goto(`${origin}/v2`, { waitUntil: "load" });
  return page;
}

const asked = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as Asked).__asked);
const shellIn = (page: Page): Promise<void> => page.locator('[data-act="me"]').first().waitFor({ timeout: 40_000 });

test("an update waits for a company on the app's own version, never for one that is older, and only that company says so", { timeout: 200_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const s = await bootScreens({ kind: "personal" }, env);
  let acme = "98.0.0";
  let update = true;
  try {
    // the app takes the name a Space gives itself, so the one behind Acme's address is called Acme
    await s.world.owner.ok("spaces.update", { name: "Acme" });
    await ownAgent((cap, input) => s.world.owner.ok(cap, input)); // without one the first page opens instead of the shell
    const page = await windowAt(s, COMPANY, () => acme, () => update);
    const line = page.getByTestId("server-line");
    await line.waitFor({ timeout: 40_000 });
    assert.match(await line.innerText(), /Acme has to update first\. It still runs Vyre 98\.0\.0\./);
    await shoot(page, OUT, "01-waits");
    await page.setViewportSize({ width: 420, height: 860 });
    await shoot(page, OUT, "02-waits-narrow");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId("server-line-ok").click();
    await line.waitFor({ state: "detached", timeout: 10_000 });
    assert.equal(await page.getByTestId("updating-screen").count(), 0);
    assert.ok((await asked(page)).includes("startup_update"));
    assert.ok(!(await asked(page)).includes("install_desktop_update"), "nothing was installed");
    await page.reload({ waitUntil: "load" });
    await shellIn(page);
    assert.equal(await line.count(), 0, "not said again on this device");

    // the person's own Space: the same update waits just as well, and nothing is said about Acme here
    const home = await windowAt(s, s.web.origin, () => acme, () => update);
    await shellIn(home);
    assert.equal(await home.getByTestId("server-line").count(), 0, "another Space does not speak about Acme");
    assert.ok(!(await asked(home)).includes("install_desktop_update"), "it waits there too");

    // Acme is older than the app already: it is said there
    acme = "97.0.0";
    update = false;
    await page.reload({ waitUntil: "load" });
    await line.waitFor({ timeout: 40_000 });
    assert.match(await line.innerText(), /Acme still runs Vyre 97\.0\.0, so some things here may not work\. The owner of Acme can update it\./);
    await shoot(page, OUT, "03-ahead");
    // and it does not keep the app old
    update = true;
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => (window as unknown as Asked).__asked.includes("install_desktop_update"), null, { timeout: 40_000 });
  } finally {
    await s.close();
  }
});
