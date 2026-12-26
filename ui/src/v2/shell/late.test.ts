// A slow connection on the computer: a chat or a project that is found after the person opened something else does not open over it.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import { keys, openCalls, t, through, withShell } from "./tests/panels.ts";
import type { Harness } from "./tests/harness.ts";

/** From now on this read or action waits until `arrive`. */
const hold = (h: Harness, name: string): Promise<unknown> =>
  h.page.evaluate(`(() => {
    const d = window.__shell.data, name = ${JSON.stringify(name)};
    window.__held = [];
    for (const k of ["get", "act"]) { const was = d[k]; d[k] = async (n, i) => { if (n === name && window.__held) await new Promise((r) => window.__held.push(r)); return was(n, i); }; }
  })()`);
const asked = (h: Harness): Promise<unknown> => h.page.waitForFunction("window.__held.length > 0");
const arrive = (h: Harness): Promise<unknown> => h.page.evaluate("(() => { const f = window.__held; window.__held = null; f.forEach((x) => x()); return new Promise((r) => setTimeout(r, 80)); })()");
const front = (h: Harness): Promise<string | null> => h.page.evaluate("document.querySelector('.sg-stage')?.hidden ? null : document.querySelectorAll('.sg-pane')[Number(document.querySelector('.sg').dataset.focus)]?.dataset.key ?? null");

const findSam = async (h: Harness): Promise<void> => {
  await h.page.keyboard.press("Control+k");
  await h.page.keyboard.type("sam");
  await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 1);
  await h.page.keyboard.press("Enter");
};

t("a person picked in search, then a project: the chat does not open over the project", () =>
  withShell(async (h) => {
    await hold(h, "shell.chat.start");
    await findSam(h);
    await asked(h);
    await openCalls(h);
    await arrive(h);
    assert.deepEqual(await keys(h), ["room.calls"]);
  }));

t("a person picked in search opens when you wait for it", () =>
  withShell(async (h) => {
    await hold(h, "shell.chat.start");
    await findSam(h);
    await asked(h);
    await arrive(h);
    assert.equal(await front(h), "room.c:th_new_sam");
  }));

t("a sentence sent from Home, then a project: it is sent, and its chat does not open over the project", () =>
  withShell(async (h) => {
    await hold(h, "shell.chat.post");
    await h.page.fill(".x7-field", "Draft the Friday email");
    await h.page.press(".x7-field", "Enter");
    await asked(h);
    // the chat is on screen at once, with the words in it: the person goes back Home and opens something else
    await h.page.click(".x7-home");
    await openCalls(h);
    await arrive(h);
    assert.deepEqual(await keys(h), ["room.calls"]);
    assert.equal((await h.page.evaluate(() => window.__shell.acts)).filter((a) => a.a === "shell.chat.post").length, 1);
  }));

t("a project looked up by its link, then another thing: what was not found does not send you Home", () =>
  withShell(async (h) => {
    await hold(h, "shell.record");
    await h.page.evaluate("window.__shell.surface.update({ place: 'p/prj_unknown' })");
    await asked(h);
    await openCalls(h);
    await arrive(h);
    assert.equal(await front(h), "room.calls");
  }));

t("the unread list asked for on Home, then a project: it does not drop over the project", () =>
  withShell(
    async (h) => {
      await hold(h, "shell.unread");
      await h.page.click(`[data-act="open-mail"]`);
      await asked(h);
      await openCalls(h);
      await arrive(h);
      assert.deepEqual(await keys(h), ["room.calls"]);
      assert.equal(await h.page.$$eval(".x7-unread", (e) => e.length), 0);
    },
    { reads: { "shell.unread": [{ threadId: "th_5", title: "Assistant", unread: 5 }] } },
  ));

t("a task opened, then Home: where the task lives is found late and does not open over Home", () =>
  withShell(
    async (h) => {
      await hold(h, "shell.task");
      await openCalls(h);
      await through(h, { kind: "task", id: "tsk_1" });
      await asked(h);
      await h.page.click(".x7-home");
      await arrive(h);
      assert.equal(await front(h), null);
      assert.deepEqual(await keys(h), ["room.calls"]);
    },
    { reads: { "shell.task": { kind: "chat", id: "th_5" } } },
  ));
