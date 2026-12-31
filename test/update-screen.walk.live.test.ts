// @tsx
// The update screen while replies run on this computer (#873, rc.45), in the real app with the desktop shell's update commands answered by a stand-in: the screen names the chat it waits on, counts the wait down,
// and offers Stop and update now; with several replies it says how many and lists nothing it does not know; pressing Stop and update now asks the shell once and the screen says it is stopping, then installing.
// Pictures (light and dark) of the waiting screen with one reply and with several go to shots-evidence/update-screen. Needs Node 24, a Chromium and VYRE_APP_DIST.
import test from "node:test";
import assert from "node:assert/strict";
import { bootScreens, browserOrSkip, seat } from "./support/mail-browser.ts";
import { shoot } from "./support/chat-shots.ts";

const OUT = "shots-evidence/update-screen";

/** The desktop shell's update commands, answered on the page; the test sends the shell's progress events through window.__shell. */
async function standIn(page: import("playwright-core").Page): Promise<void> {
  // the test runner compiles this file with esbuild's keepNames, which wraps the named functions below in __name(...); the page has no such helper, so the whole script threw and the shell stand-in never existed
  await page.addInitScript("window.__name = window.__name || ((f) => f);");
  await page.addInitScript(() => {
    const w = window as unknown as {
      __TAURI__: unknown;
      __shell: { emit(p: unknown): void; asked: string[] };
    };
    const handlers: Array<(e: { payload: unknown }) => void> = [];
    const asked: string[] = [];
    w.__shell = { emit: (p) => handlers.forEach((h) => h({ payload: p })), asked };
    w.__TAURI__ = {
      core: {
        invoke: (cmd: string) => {
          asked.push(cmd);
          if (cmd === "startup_update")
            return Promise.resolve({
              phase: "available",
              current: "1.0.0-rc.43",
              channel: "stable",
              version: "1.0.0-rc.44",
              notes: null,
              checkedAt: Date.now(),
            });
          if (cmd === "install_desktop_update") return new Promise(() => undefined); // the shell restarts the app: never settles
          if (cmd === "update_stop_now") return Promise.resolve(true);
          if (cmd === "update_later") return Promise.resolve(true);
          return Promise.reject(new Error(`not in this stand-in: ${cmd}`));
        },
      },
      event: {
        listen: (_name: string, h: (e: { payload: unknown }) => void) => {
          handlers.push(h);
          return Promise.resolve(() => undefined);
        },
      },
    };
  });
}

/** The screen is up before the app listens for the shell's progress, so an event sent at once can be lost. The app asks to install only after it listens: wait for that ask. */
async function listening(page: import("playwright-core").Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { __shell: { asked: string[] } }).__shell.asked.includes("install_desktop_update"),
    undefined,
    { timeout: 40_000 },
  );
}

test(
  "the update screen names the reply it waits on, counts down, and stops it on request",
  { timeout: 200_000 },
  async (t) => {
    const env = await browserOrSkip();
    if (typeof env === "string") {
      t.skip(env);
      return;
    }
    const s = await bootScreens({ kind: "personal" }, env);
    try {
      const me = await seat(s, s.world.owner, "Owner");
      await standIn(me.page);
      await me.page.goto(`${s.web.origin}/chat`, { waitUntil: "load" });
      await me.page.getByTestId("updating-screen").waitFor({ timeout: 40_000 });
      await listening(me.page);
      const emit = (p: unknown): Promise<void> =>
        me.page.evaluate((x) => (window as unknown as { __shell: { emit(p: unknown): void } }).__shell.emit(x), p);
      const text = async (id: string): Promise<string> =>
        (await me.page.getByTestId(id).innerText()).replace(/\s+/g, " ").trim();

      // one reply: the chat's name, the time left, and the action
      await emit({
        phase: "waiting",
        downloaded: 0,
        total: null,
        turns: 1,
        chats: ["Rivera intake"],
        left: 522,
        of: 600,
      });
      await me.page.getByTestId("updating-stop-now").waitFor({ timeout: 10_000 });
      assert.match(await text("updating-line"), /Waiting for the reply in .Rivera intake. to finish/);
      assert.match(await text("updating-left"), /8:42 left, then Vyre updates on its own/);
      await shoot(me.page, OUT, "01-one-reply");

      // the time goes down
      await emit({
        phase: "waiting",
        downloaded: 0,
        total: null,
        turns: 1,
        chats: ["Rivera intake"],
        left: 519,
        of: 600,
      });
      await me.page.getByText("8:39 left", { exact: false }).waitFor({ timeout: 10_000 });

      // several replies
      await emit({
        phase: "waiting",
        downloaded: 0,
        total: null,
        turns: 3,
        chats: ["Rivera intake", "Weekly report", "Intake bot"],
        left: 300,
        of: 600,
      });
      await me.page.getByText("5:00 left", { exact: false }).waitFor({ timeout: 10_000 });
      const several = await text("updating-line");
      assert.match(several, /Waiting for the replies in .Rivera intake. and 2 other chats to finish/, several);
      await me.page.getByTestId("updating-later").waitFor({ timeout: 10_000 });
      await shoot(me.page, OUT, "02-several-replies");

      // Stop and update now: the shell is asked once, the button says Stopping, and the screen goes on to installing
      await me.page.getByTestId("updating-stop-now").click();
      await me.page.getByText("Stopping", { exact: true }).waitFor({ timeout: 10_000 });
      await shoot(me.page, OUT, "03-stopping");
      await emit({ phase: "stopping", downloaded: 0, total: null, turns: 3 });
      await emit({ phase: "installing", downloaded: 0, total: null });
      await me.page.getByTestId("updating-line").waitFor({ timeout: 10_000 });
      await shoot(me.page, OUT, "04-installing");
      const asked = await me.page.evaluate(() => (window as unknown as { __shell: { asked: string[] } }).__shell.asked);
      assert.equal(
        asked.filter((c) => c === "update_stop_now").length,
        1,
        "the shell was asked to stop the replies once",
      );
      assert.equal(await me.page.getByTestId("updating-stop-now").count(), 0, "no Stop once it is installing");
    } finally {
      await s.close();
    }
  },
);

test("Later closes the screen with the replies running, and the app opens", { timeout: 200_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const s = await bootScreens({ kind: "personal" }, env);
  try {
    const me = await seat(s, s.world.owner, "Owner");
    await standIn(me.page);
    await me.page.goto(`${s.web.origin}/chat`, { waitUntil: "load" });
    await me.page.getByTestId("updating-screen").waitFor({ timeout: 40_000 });
    await listening(me.page);
    await me.page.evaluate(() =>
      (window as unknown as { __shell: { emit(p: unknown): void } }).__shell.emit({
        phase: "waiting",
        downloaded: 0,
        total: null,
        turns: 1,
        chats: ["Rivera intake"],
        left: 400,
        of: 600,
      }),
    );
    await me.page.getByTestId("updating-later").click();
    await me.page.getByTestId("updating-screen").waitFor({ state: "detached", timeout: 15_000 });
    const asked = await me.page.evaluate(() => (window as unknown as { __shell: { asked: string[] } }).__shell.asked);
    assert.equal(asked.filter((c) => c === "update_later").length, 1, "the shell was told once");
    assert.equal(asked.filter((c) => c === "update_stop_now").length, 0, "no reply was stopped");
    // the app opens behind it (the stand-in answers none of the shell's start commands, so what opens is the app's own "did not start" screen: the update screen is gone and the app is what shows)
    await me.page
      .getByTestId("first-entry-card")
      .or(me.page.getByTestId("shell"))
      .or(me.page.getByTestId("step-start-failed"))
      .or(me.page.getByTestId("lock-password"))
      .first()
      .waitFor({ timeout: 40_000 });
    assert.equal(await me.page.getByTestId("updating-screen").count(), 0, "the update screen did not come back");
  } finally {
    await s.close();
  }
});
