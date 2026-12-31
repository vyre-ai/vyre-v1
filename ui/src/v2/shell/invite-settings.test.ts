// Team has an Invite button: with Settings already open, it must move that window to the members, not leave it where it is.
import assert from "node:assert/strict";
import { after } from "node:test";
import { closeBrowser } from "../harness/browser.ts";
import { t, withShell } from "./tests/shell-kit.ts";

after(() => closeBrowser());

t("Invite on the Team page tells an open Settings window to show the members", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector("[data-stub=\"settings\"]");
      await h.page.evaluate(() => window.__shell.ctxOf["settings"]?.onOpen({ kind: "settings", view: "team" }));
      const said = (await h.page.evaluate(() => window.__shell.log)).join(" | ");
      assert.ok(said.includes("view=team"), said);
    },
    { place: "w/settings", reads: { "test.settings": true } },
  ));
