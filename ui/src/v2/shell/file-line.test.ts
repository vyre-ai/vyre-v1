// The line on Home about a file an agent was asked about.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

async function withShell(fn: (h: Harness) => Promise<void>, o: Parameters<typeof open>[0] = {}): Promise<void> {
  const h = await open(o);
  try {
    await fn(h);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
}

/** A person goes to Files, asks about two files on their pages, and comes back to Home. */
const asked = (h: Harness) => h.page.evaluate(() => {
  window.__shell.surface.update({ place: "w/files" } as never);
  const now = window.__shell.clock.now();
  const work = (title: string, at: number) => ({ agentId: "agt_mira", name: "Mira", title, thread: "th_mira", seq: 4, n: 1, before: "", at });
  window.__shell.remember("f_new", work("<b>Q4</b>.md", now - 1000));
  window.__shell.remember("f_old", work("Old.md", now - 5000));
  window.__shell.surface.update({ place: "" } as never);
});
const lines = (h: Harness) => h.page.$$eval('.x7-wall [data-act="open-tool"][data-k="file"]', (e) => e.map((x) => [x.getAttribute("data-p"), x.textContent]));

t("Home says one line about the newest file an agent was asked about, and nothing when there is none", () =>
  withShell(async (h) => {
    assert.deepEqual(await lines(h), []);
    await asked(h);
    await h.page.waitForSelector('.x7-wall [data-k="file"]');
    assert.deepEqual(await lines(h), [["f_new", "Mira is working on <b>Q4</b>.md"]]);
  }));

t("the line says what the server says, and goes once nothing is waiting to be seen", () =>
  withShell(
    async (h) => {
      await asked(h);
      await h.page.waitForSelector('.x7-wall [data-k="file"]');
      assert.deepEqual(await lines(h), [["f_new", "Mira changed <b>Q4</b>.md"]]);
      await h.page.evaluate(() => {
        window.__shell.surface.update({ place: "w/files" } as never);
        window.__shell.remember("f_new", null);
        window.__shell.remember("f_old", null);
        window.__shell.surface.update({ place: "" } as never);
      });
      await h.page.waitForSelector('.x7-wall [data-k="file"]', { state: "detached" });
    },
    { reads: { "shell.file_work": { state: "changed" } } },
  ));
