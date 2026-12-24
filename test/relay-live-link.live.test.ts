// A Space reached through the relay (<name>.vyre.run) holds its live link like a direct one (Larkin, 10 Dec 2026: "Reconnecting" almost all the time). The real phone shell (relay/client/shell, built as the deploy builds it),
// served by a local copy of the relay Worker (workerd, from tools/wrangler), in front of a real daemon, in a real Chromium on an https address that is not loopback (so the vault key door is in play).
// Over RELAY_WALK_S seconds (default 600) it holds one live link and, in the middle of it:
//   1 the box stops answering for 12 s while the page asks for something: that request waits and is answered when the box is back (a request in progress is not killed at the dial limit), the connection and the live socket are not touched, no "Reconnecting", no new live.opened
//   2 the browser stops the service worker (CDP ServiceWorker.stopAllWorkers): the page learns at once and reconnects (one new live.opened), still no "Reconnecting" in the title bar
// Needs a Chromium (CHROME_BIN), a web export (VYRE_APP_DIR or apps/app/dist) and tools/wrangler installed (npm ci --prefix tools/wrangler); without tools/wrangler it is skipped, and VYRE_REQUIRE_CHROME=1 makes a missing Chromium or export a failure.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { startDaemon, ADMIN_TOKEN, REPO } from "../apps/app/tests/support/fresh-space.ts";
import { PASSWORD } from "./getting-in-kit.test.ts";

const WRANGLER = path.join(REPO, "tools/wrangler/node_modules/.bin/wrangler");
const ESBUILD = path.join(REPO, "tools/wrangler/node_modules/.bin/esbuild");
const HOST = "probe.test"; // not loopback: the vault key door only opens for an https address that is not this computer
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });

test(
  "a Space on the relay holds one live link through a 12 s stall of the box and a stopped service worker",
  { timeout: (Number(process.env["RELAY_WALK_S"] ?? 600) + 300) * 1000 },
  async (t) => {
    const required = process.env["VYRE_REQUIRE_CHROME"] === "1";
    const skip = (why: string): void => {
      if (required) assert.fail(`${why} (VYRE_REQUIRE_CHROME is set)`);
      t.skip(why);
    };
    if (!fs.existsSync(WRANGLER)) return t.skip("tools/wrangler is not installed (npm ci --prefix tools/wrangler)");
    const pw = await import("playwright-core");
    const chromium = pw.chromium ?? (pw as unknown as { default: typeof pw }).default.chromium;
    const exe = process.env["CHROME_BIN"] || chromium.executablePath();
    if (!fs.existsSync(exe)) return skip(`no Chromium at ${exe}`);
    const appDir = process.env["VYRE_APP_DIR"] ?? process.env["VYRE_APP_DIST"] ?? path.join(REPO, "apps/app/dist");
    if (!fs.existsSync(path.join(appDir, "index.html"))) return skip("no web export (VYRE_APP_DIR)");
    const walkS = Number(process.env["RELAY_WALK_S"] ?? 600);

    const port = await freePort();
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-relay-walk-"));
    const rig = path.join(REPO, `relay/worker/.walk-${process.pid}`);
    let relay: ChildProcess | undefined;
    let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
    let ctx: import("playwright-core").BrowserContext | undefined;
    const tlsWas = process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
    let watch: ReturnType<typeof setInterval> | undefined;
    try {
      // the shell as the deploy builds it, and the Worker as `wrangler dev` runs it (the entry is the Worker plus the classes the tests import from it)
      fs.mkdirSync(rig, { recursive: true });
      const built = spawnSync(
        ESBUILD,
        [
          path.join(REPO, "relay/client/shell/boot.js"),
          path.join(REPO, "relay/client/shell/sw.js"),
          "--bundle",
          "--format=iife",
          "--target=es2022",
          "--minify",
          `--outdir=${path.join(rig, "shell-dist/__vyre")}`,
        ],
        { encoding: "utf8" },
      );
      assert.equal(built.status, 0, built.stderr);
      fs.writeFileSync(
        path.join(rig, "entry.js"),
        `export { default, CodeSlot, PairTicket, RouteRelay, SigninSlot, GithubLinks, HostSlot } from "../index.js";\n`,
      );
      fs.writeFileSync(
        path.join(rig, "wrangler.toml"),
        [
          'name = "vyre-relay-walk"',
          'main = "entry.js"',
          'compatibility_date = "2026-09-01"',
          "workers_dev = false",
          "[vars]",
          `STAGE_HOST = "${HOST}"`,
          'STAGE_NAME = "invitestage"',
          `RELAY_PUBLIC_URL = "wss://${HOST}:${port}"`,
          "[assets]",
          'directory = "./shell-dist"',
          'binding = "ASSETS"',
          "run_worker_first = true",
          ...[
            "ROUTES:RouteRelay",
            "TICKETS:PairTicket",
            "CODES:CodeSlot",
            "SIGNIN:SigninSlot",
            "GITHUB:GithubLinks",
            "HOSTS:HostSlot",
          ].flatMap((b) => [
            "[[durable_objects.bindings]]",
            `name = "${b.split(":")[0]}"`,
            `class_name = "${b.split(":")[1]}"`,
          ]),
          "[[migrations]]",
          'tag = "v1"',
          'new_sqlite_classes = ["RouteRelay", "PairTicket", "CodeSlot", "SigninSlot", "GithubLinks", "HostSlot"]',
        ].join("\n"),
      );
      process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0"; // the local relay's own certificate, for the probe below and for the daemon's dial
      relay = spawn(
        WRANGLER,
        [
          "dev",
          "-c",
          path.join(rig, "wrangler.toml"),
          "--local",
          "--local-protocol",
          "https",
          "--port",
          String(port),
          "--persist-to",
          path.join(work, "do"),
        ],
        { cwd: rig, stdio: ["ignore", "ignore", "ignore"] },
      );
      for (let i = 0; ; i++) {
        const up = await fetch(`https://localhost:${port}/health`).then(
          (r) => r.ok,
          () => false,
        );
        if (up) break;
        if (i > 120) assert.fail("the local relay did not come up in 60 s");
        await sleep(500);
      }

      process.env["VYRE_PHONE_RELAY_URL"] = `wss://localhost:${port}`;
      process.env["VYRE_APP_DIR"] = appDir;
      daemon = await startDaemon(path.join(work, "space"), ["--space", "spc_probe", "--space-name", "Probe"]);
      const call = async (cap: string): Promise<{ data?: Record<string, unknown> }> =>
        (await (
          await fetch(`${daemon!.url}/v1/${cap.replaceAll(".", "/")}`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${ADMIN_TOKEN}` },
            body: JSON.stringify({
              idempotencyKey: `walk-${cap}-${Math.random()}`,
              name: "invitestage",
              nickname: "Probe",
            }),
          })
        ).json()) as { data?: Record<string, unknown> };
      await call("network.phone_claim");
      let key = "";
      for (let i = 0; i < 40 && !key; i++) {
        await sleep(500);
        key = /#box=([A-Za-z0-9_-]{43})/.exec(String((await call("network.phone")).data?.["link"] ?? ""))?.[1] ?? "";
      }
      assert.ok(key, "the Space claimed its name and has a link with its key");

      const origin = `https://${HOST}:${port}`;
      ctx = await chromium.launchPersistentContext(path.join(work, "profile"), {
        executablePath: exe,
        // a service worker's lifetime differs in the headless shell: headed under xvfb where there is a display
        headless: !process.env["DISPLAY"],
        args: ["--no-sandbox", "--ignore-certificate-errors", `--host-resolver-rules=MAP ${HOST} 127.0.0.1`],
        viewport: { width: 1440, height: 900 },
      });
      const page = await ctx.newPage();
      await page.goto(`${origin}/#box=${key}`);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });
      await sleep(1500);
      const u = new URL(daemon.claim!);
      await page.goto(`${origin}${u.pathname}${u.hash}`);
      await page.getByTestId("claim-name").fill("Maya Chen");
      await page.getByTestId("claim-username").fill("maya");
      await page.getByTestId("claim-password").fill(PASSWORD);
      await page.getByTestId("claim-confirm").fill(PASSWORD);
      await page.getByTestId("claim-next").click();
      await page.getByTestId("claim-create").click();
      await page.getByTestId("shell").or(page.getByTestId("mobile-shell")).first().waitFor({ timeout: 60_000 });
      await page
        .getByTestId("onboarding-close")
        .or(page.getByTestId("onboarding-x"))
        .first()
        .click({ timeout: 8_000 })
        .catch(() => undefined);

      // the server's own count of live links, read from its log
      const live = (): { opened: number; closed: { reason: string; openMs: number }[] } => {
        const db = new DatabaseSync(path.join(work, "space", "logs.db"), { readOnly: true });
        try {
          const rows = db
            .prepare("SELECT msg, attrs FROM logs WHERE msg IN ('live.opened','live.closed') ORDER BY id")
            .all() as { msg: string; attrs: string | null }[];
          return {
            opened: rows.filter((r) => r.msg === "live.opened").length,
            closed: rows
              .filter((r) => r.msg === "live.closed")
              .map((r) => ({ ...(JSON.parse(r.attrs ?? "{}") as { reason: string; openMs: number }) })),
          };
        } finally {
          db.close();
        }
      };
      await sleep(8_000); // the first sign-in links settle (a claim page's own socket closes as the app loads)
      const base = live();
      const cdp = await ctx.newCDPSession(page);
      let reconnecting = 0;
      watch = setInterval(() => {
        void page
          .evaluate(() => /Reconnecting/.test(document.body?.innerText ?? ""))
          .then(
            (r) => {
              if (r) reconnecting++;
            },
            () => undefined,
          );
      }, 500);
      const at = (fraction: number): number => Math.round(walkS * fraction * 1000);
      const started = Date.now();
      const sleepUntil = (ms: number): Promise<void> => sleep(Math.max(0, started + ms - Date.now()));

      await sleepUntil(at(0.3));
      // 1 the box stops answering for 12 s with one request in flight
      const answered = page.evaluate(() =>
        fetch("/v1/identity/whoami", { headers: { authorization: "Bearer x" } }).then(
          (r) => r.status,
          (e) => String(e),
        ),
      );
      process.kill(daemon.child.pid!, "SIGSTOP");
      await sleep(12_000);
      process.kill(daemon.child.pid!, "SIGCONT");
      const status = await answered;
      assert.ok(
        typeof status === "number" && status !== 504 && status !== 503,
        `the request held 12 s by the box was answered by the box, not failed at the dial limit (got ${String(status)})`,
      );
      await sleep(6_000);
      const afterStall = live();
      assert.equal(afterStall.opened, base.opened, "the 12 s stall opened no new live link");
      assert.equal(afterStall.closed.length, base.closed.length, "and closed none");

      await sleepUntil(at(0.6));
      // 2 the browser stops the service worker
      await cdp.send("ServiceWorker.enable" as never).catch(() => undefined);
      await cdp.send("ServiceWorker.stopAllWorkers" as never);
      await sleep(10_000);
      const afterStop = live();
      assert.equal(afterStop.opened, base.opened + 1, "the page learned the worker was gone and reconnected once");

      await sleepUntil(at(1));
      clearInterval(watch);
      const end = live();
      assert.equal(end.opened, base.opened + 1, "no other live link was opened in the whole run");
      assert.equal(reconnecting, 0, "the title bar never said Reconnecting");
    } finally {
      clearInterval(watch);
      if (tlsWas === undefined) delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
      else process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = tlsWas;
      daemon?.child.kill("SIGCONT");
      await Promise.race([ctx?.close().catch(() => undefined), sleep(10_000)]);
      daemon?.child.kill("SIGTERM");
      relay?.kill("SIGTERM");
      fs.rmSync(rig, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
