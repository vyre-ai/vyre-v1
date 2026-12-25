// @tsx
// The desktop app and a company's server on different versions, in the real app: the update screen never opens, nothing is installed, and the person reads which Space it waits for.
// The company is a second Space at another address, the way it is for a person: the server on this computer comes with the app and holds nothing. Only its version is a stand-in here.
// Pictures (light and dark, wide and narrow) go to shots-evidence/update-server. Needs Node 24, a Chromium and VYRE_APP_DIST.
import test from "node:test";
import assert from "node:assert/strict";
import { bootScreens, browserOrSkip, seat } from "./support/mail-browser.ts";
import { shoot } from "./support/chat-shots.ts";

const COMPANY = "https://acme.example";
const OUT = "shots-evidence/update-server";

test(
  "an update newer than the Space's server is not installed, and the app says why, once",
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
      await me.page.addInitScript("window.__name = window.__name || ((f) => f);");
      await me.page.addInitScript(() => {
        const asked: string[] = [];
        (window as unknown as { __asked: string[] }).__asked = asked;
        // the stand-in answers the update commands only
        (window as unknown as { __TAURI__: unknown }).__TAURI__ = {
          core: {
            invoke: (cmd: string) => {
              asked.push(cmd);
              return cmd === "startup_update" || cmd === "check_desktop_update"
                ? Promise.resolve({
                    phase: "available",
                    current: "98.0.0",
                    channel: "stable",
                    version: "99.0.0",
                    notes: null,
                    checkedAt: Date.now(),
                  })
                : Promise.reject(new Error(`not in this stand-in: ${cmd}`));
            },
          },
          event: { listen: () => Promise.resolve(() => undefined) },
        };
      });
      await me.page.route(`${COMPANY}/healthz`, (r) =>
        r.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ok: true, version: "97.0.0", roles: ["space"], space: "spc_acme" }),
        }),
      );
      await me.page.addInitScript((address: string) => {
        const row = { address, name: "Acme", spaceId: "spc_acme", kind: "team", via: "app", usedAt: Date.now() };
        if (!localStorage.getItem("vyre.spaces.v1"))
          localStorage.setItem("vyre.spaces.v1", JSON.stringify({ spaces: [row] }));
      }, COMPANY);
      await me.page.goto(`${s.web.origin}/v2`, { waitUntil: "load" });
      const line = me.page.getByTestId("server-line");
      await line.waitFor({ timeout: 40_000 });
      assert.match(await line.innerText(), /still runs Vyre \d+\.\d+\.\d+\S*, and this app is 98\.0\.0/);
      await shoot(me.page, OUT, "01-ahead");
      await me.page.getByTestId("server-line-ok").click();
      await me.page.getByText("Acme has to update first. It still runs Vyre 97.0.0.").waitFor({ timeout: 10_000 });
      await shoot(me.page, OUT, "02-waits");
      await me.page.setViewportSize({ width: 420, height: 860 });
      await shoot(me.page, OUT, "03-waits-narrow");
      await me.page.getByTestId("server-line-ok").click();
      await line.waitFor({ state: "detached", timeout: 10_000 });
      assert.equal(await me.page.getByTestId("updating-screen").count(), 0);
      const asked = await me.page.evaluate(() => (window as unknown as { __asked: string[] }).__asked);
      assert.ok(asked.includes("startup_update"));
      assert.ok(!asked.includes("install_desktop_update"), "nothing was installed");
      await me.page.reload({ waitUntil: "load" });
      await me.page.waitForFunction(() =>
        (window as unknown as { __asked: string[] }).__asked.includes("startup_update"),
      );
      await me.page.waitForTimeout(3000);
      assert.equal(await line.count(), 0, "not said again on this device");
    } finally {
      await s.close();
    }
  },
);
