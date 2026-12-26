// The account menu, in a real browser on the sample provider.
import assert from "node:assert/strict";
import { acts, keys, openCalls, t, texts, withShell } from "./tests/panels.ts";

/* ---------- the account menu ---------- */
// Compute Manager is one line in this menu: team/v1/DESIGN-COMPUTERS-AND-STORAGE.md, "The menu row is one line"
t("the account menu: Spaces with a plus, Team, Compute Manager, AI accounts, Skills and Connectors, the three looks, one icon row", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    assert.deepEqual(await texts(h, ".x7-acct .sg-mh b"), ["Jordan Lee"]);
    assert.deepEqual(await texts(h, ".x7-acct .sg-mh .dim"), ["Owner \u00b7 jordan@northwind.example"], "the role in this Space and the email, from the product");
    assert.deepEqual(await texts(h, ".x7-acct .x7-ml span"), ["Spaces"]);
    assert.deepEqual(await texts(h, ".x7-acct > button"), ["Northwind", "Personal", "Team", "Compute Manager", "AI accounts", "Skills & Connectors", "Add your iPhone"]);
    assert.deepEqual(await h.page.$$eval(".x7-acct .x7-mi button", (b) => b.map((x) => x.getAttribute("aria-label"))), ["Light", "Dark", "Like the computer", "Customize", "Settings", "Away", "Report a problem", "Sign out"]);
    assert.equal(await h.page.getAttribute('.x7-acct [data-act="space"][data-id=""]', "aria-checked"), "true");
    assert.equal(await h.page.getAttribute(".sg-me", "aria-expanded"), "true");
    // light, dark and like the computer: drawn signs, the chosen one marked; a press asks the app and the menu stays
    const signs = h.page.locator(".x7-acct [data-act=look]");
    assert.deepEqual(await signs.evaluateAll((els) => els.map((e) => e.getAttribute("title") + ":" + e.getAttribute("aria-checked"))), ["Light:false", "Dark:false", "Like the computer:true"]);
    assert.equal(await h.page.$$eval(".x7-acct [data-act=look] svg", (s) => s.filter((e) => e.childElementCount > 0).length), 3, "each sign is drawn");
    await h.page.click(".x7-acct [data-act=look][data-k=dark]");
    assert.deepEqual(await h.page.evaluate(() => window.__shell.actions.filter((a) => a.type === "look-mode")), [{ type: "look-mode", mode: "dark" }]);
    assert.equal(await h.page.locator(".x7-acct").count(), 1);
  }));

t("the menu: arrow keys move between rows, Esc and a press elsewhere put it away", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    assert.equal(await h.page.evaluate(() => document.activeElement?.textContent?.trim()), "Northwind", "the first row has the focus");
    await h.page.keyboard.press("ArrowDown");
    assert.equal(await h.page.evaluate(() => document.activeElement?.textContent?.trim()), "Personal");
    await h.page.keyboard.press("ArrowUp");
    await h.page.keyboard.press("ArrowUp");
    assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Sign out", "it wraps");
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.$$eval(".x7-acct", (e) => e.length), 0);
    await h.page.click(".sg-me");
    await h.page.click(".x7-wall");
    assert.equal(await h.page.$$eval(".x7-acct", (e) => e.length), 0);
  }));

t("Team, AI accounts, Skills & Connectors, Customize and Settings open as windows", () =>
  withShell(async (h) => {
    for (const [row, key] of [["Team", "team"], ["AI accounts", "ai"], ["Skills & Connectors", "skills"]] as const) {
      await h.page.click(".sg-me");
      await h.page.click(`.x7-acct button:has-text("${row}")`);
      assert.ok((await keys(h)).includes(key), row + " opened");
    }
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [aria-label="Settings"]');
    assert.ok((await keys(h)).includes("settings"));
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("mount settings") === false, "not registered in the stand-in, shows its name");
  }));

t("another Space: the name, the wall and the counts change, and the windows are put away", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [data-act="space"][data-id="own"]');
    await h.page.waitForFunction(() => document.querySelector(".sg-space span")?.textContent === "Personal");
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
    assert.equal(await h.page.$$eval(".x7-panel", (e) => e.length), 0);
    assert.equal(await h.page.$$eval(".x7-state button", (e) => e.length), 0, "nothing running, nothing waiting, no messages: nothing shown");
    assert.ok((await acts(h)).some((a) => a.a === "shell.space.switch" && (a.input as { id: string }).id === "own"));
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("unmount room"));
  }));

t("another Space that has an address is opened by the host, not switched inside the shell", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-me");
      await h.page.click('.x7-acct [data-act="space"][data-id="sp_2"]');
      const opens = (await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] === "open-space");
      assert.deepEqual(opens, [{ type: "open-space", id: "sp_2", address: "https://harbor.example/v2" }]);
      assert.equal(await h.page.$$eval(".x7-acct", (e) => e.length), 0, "the menu is put away");
      assert.deepEqual((await acts(h)).filter((a) => a.a === "shell.space.switch"), [], "no switch call: the address is the switch");
      assert.deepEqual(await texts(h, ".sg-space span"), ["Northwind"], "nothing changed in this window");
    },
    { reads: { "shell.spaces": [{ id: "sp_1", name: "Northwind", active: true }, { id: "sp_2", name: "Harbor Dental", active: false, address: "https://harbor.example/v2" }] } },
  ));

t("the Spaces this device is signed in to are listed with the current one, and a press asks the app to open one", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-me");
      assert.deepEqual(await h.page.$$eval('.x7-acct [data-act="space"]', (e) => e.map((x) => (x as HTMLElement).dataset["id"])), ["sp_1", "sp_9"], "one row each, the current one once");
      await h.page.click('.x7-acct [data-act="space"][data-id="sp_9"]');
      const opens = (await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] === "open-space");
      assert.deepEqual(opens, [{ type: "open-space", id: "sp_9", here: true }]);
      assert.deepEqual((await acts(h)).filter((a) => a.a === "shell.space.switch"), []);
    },
    { reads: { "shell.spaces": [{ id: "sp_1", name: "Northwind", active: true }], "session.spaces": [{ id: "sp_1", name: "Northwind", active: true }, { id: "sp_9", name: "Acme Legal", active: false }] } },
  ));

// the app sends the waiting deletes and only then gives up the sign-in, so the screen must not end it first
t("sign out goes one way, through the app", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [aria-label="Sign out"]');
    assert.deepEqual((await acts(h)).filter((a) => a.a === "shell.signout"), []);
    assert.deepEqual((await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] !== "history"), [{ type: "signout" }]);
  }));

t("the account menu adds your iPhone: the press closes the menu and asks the app for its window", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [data-act="add-phone"]');
    assert.equal(await h.page.$(".x7-acct"), null);
    assert.deepEqual((await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] !== "history"), [{ type: "add-phone" }]);
  }));

t("Team chosen from the menu again goes back to everyone: the open screen is told there is no profile", () =>
  withShell(async (h) => {
    const team = '.x7-acct [data-act="open-tool"][data-k="team"]';
    await h.page.click(".sg-me");
    await h.page.click(team);
    await h.page.evaluate(() => void window.__shell.log.splice(0));
    await h.page.click(".sg-me");
    await h.page.click(team);
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("update team id="));
  }));
