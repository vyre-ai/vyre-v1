// The one composer's Send: off while there is nothing to send, on for words or a file, however they got there.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser } from "./tests/harness.ts";
import { withShell } from "./tests/shell-kit.ts";
import type { Harness } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

const SEND = '.sg-dockbar [data-act="send"]';
const off = (h: Harness) => h.page.$eval(SEND, (b) => b.getAttribute("aria-disabled") === "true" && b.classList.contains("off"));

t("Send is off on an empty field and on only spaces, on for words, and off again once they are sent", () =>
  withShell(async (h) => {
    assert.equal(await off(h), true);
    await h.page.fill(".x7-field", "   ");
    assert.equal(await off(h), true);
    await h.page.fill(".x7-field", "Hello");
    assert.equal(await off(h), false);
    await h.page.click(SEND);
    await h.page.waitForFunction(() => document.querySelector<HTMLInputElement>(".x7-field")?.value === "");
    assert.equal(await off(h), true);
  }));

t("words the app puts in the box itself turn Send on, and emptying it turns it off", () =>
  withShell(async (h) => {
    await h.page.$eval(".x7-field", (e) => void ((e as HTMLInputElement).value = "Kept words"));
    assert.equal(await off(h), false);
    await h.page.$eval(".x7-field", (e) => void ((e as HTMLInputElement).value = ""));
    assert.equal(await off(h), true);
  }));

t("a file alone turns Send on, and taking it out turns it off", () =>
  withShell(async (h) => {
    await h.page.click('.x7-wall [data-act="open-tool"][data-k="forum"]');
    await h.page.click('[data-act="plus"]');
    await h.page.waitForSelector(".x7-tray .v-chip");
    assert.equal(await off(h), false);
    await h.page.click('[data-act="drop-file"]');
    assert.equal(await off(h), true);
  }));

t("the plus on Home takes a file, says who gets it, and Send hands it to your chat with the Assistant", () =>
  withShell(async (h) => {
    await h.page.click('[data-act="plus"]');
    await h.page.waitForSelector(".x7-tray .v-chip");
    assert.match((await h.page.textContent(".x7-tray")) ?? "", /Your Assistant gets these/);
    await h.page.fill(".x7-field", "Read this");
    await h.page.click(SEND);
    await h.page.waitForFunction(() => !document.querySelector(".x7-tray"));
    await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.home.say" && (a.input as { text: string }).text === "Read this" && (a.input as { files?: File[] }).files?.[0]?.name === "plan.txt"));
  }));
