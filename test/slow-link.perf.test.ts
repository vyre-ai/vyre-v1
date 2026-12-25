// @tsx
// HOW FAST A PRESS ANSWERS FAR FROM THE SERVER. The link here adds 250 ms to every trip (a Mac in Thailand and a server in Europe or the US). Four things a person does all day are pressed: Files,
// one file, a project from the chats sidebar, and a chat. Each must be drawn inside its budget, first time and again, and the requests each press waited on are printed with their times.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeBundle } from "../client/src/crypto/keys.ts";
import { holdKeyOnOwnNode } from "../client/src/gateway/local-key.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { boot, scriptedModel, stop } from "./support/eco-live.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
// In milliseconds, over the slow link: about one trip (250 ms) more than each press took when the budgets were set, so one new wait in a row turns this red.
const BUDGET: Record<string, number> = { files: 450, file: 900, chats: 350, project: 1500, chat: 950 };
const LINK = { latency: 250, downloadThroughput: (24 * 1_000_000) / 8, uploadThroughput: 625_000 };

test("slow link: Files, a file, a project and a chat open at once", async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) return void t.skip("VYRE_APP_DIST required for production browser evidence");
  const pw = await import("playwright-core");
  const exe = process.env["CHROME_BIN"] || pw.chromium.executablePath();
  assert.ok(fs.existsSync(exe), `a browser is required at ${exe}`);
  const fresh = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-slow-")));
  const d = await boot(
    fresh,
    scriptedModel(async function* () {}),
    {
      appDir: path.resolve(dist),
      config: loadConfig(
        ["--data-dir", fresh, "--port", "0", "--space", "spc_slow", "--space-name", "Northwind"],
        {},
        "1.2.3",
      ),
    },
  );
  const browser = await pw.chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  try {
    const PASSWORD = "slow link password 4417";
    const code = /claim\/([^#]+)/.exec(d.claim!.url)![1]!;
    const spaceId = /s=([^&]+)/.exec(d.claim!.url)![1]!;
    const made = await makeBundle(PASSWORD, "slow-recovery-code-1", { spaceId });
    const claimed = await fetch(`${d.url}/v1/identity/claim_owner`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code,
        spaceId,
        displayName: "Ilian Ibarra",
        username: "ilian",
        password: PASSWORD,
        deviceName: "perf",
        deviceClass: "desktop",
        keys: {
          personKeyByPassword: made.personKeyByPassword,
          personKeyByRecovery: made.personKeyByRecovery,
          publicKey: made.publicKey,
          privateKeyWrapped: made.privateKeyWrapped,
          spaceKeys: made.spaceKeys ?? [],
        },
      }),
    });
    assert.equal(claimed.status, 200, await claimed.clone().text());
    const token = ((await claimed.json()) as Any).data.session.token as string;
    assert.equal(await holdKeyOnOwnNode(d.url, token, made.personKey), true);
    let n = 0;
    const call = async (cap: string, input: Record<string, unknown>): Promise<Any> => {
      for (let attempt = 0; ; attempt++) {
        const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ idempotencyKey: `slow-${cap}-${++n}`, ...input }),
        });
        const j = (await r.json()) as Any;
        if (r.status === 200) return j.data;
        if (r.status === 429 && attempt < 30) await new Promise((res) => setTimeout(res, 1500));
        else throw new Error(`${cap}: ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
      }
    };
    for (const flow of ["team", "personal", "member"]) await call("spaces.onboarding.seen", { flow });
    const me = (await call("identity.whoami", {})).principal.id as string;
    for (const name of ["planning", "deliveries", "questions"]) {
      const threadId = (await call("channels.create", { name, visibility: "public" })).channel.mainThreadId;
      for (let m = 0; m < 12; m++)
        await call("chat.post", { threadId, body: `Line ${m + 1} in ${name}: who answers the open questions.` });
    }
    const tree = await call("files.tree", {});
    const root = (tree.roots as Any[]).find((r) => r.kind === "folder" && r.folderId)?.folderId;
    for (let i = 0; i < 12; i++)
      await call("files.create", {
        folderId: root,
        name: `Plan ${i + 1}.md`,
        content: { text: `# Plan ${i + 1}\n\n${"A line of the document. ".repeat(40)}\n` },
      });
    for (const title of ["Harbour fit-out", "Spring orders"]) await call("projects.create", { title, type: "project" });
    const marker = (await call("spaces.get", {})).space.fingerprint as string;
    const session = {
      baseUrl: d.url,
      token,
      personId: me,
      marker,
      def: {
        spaceId,
        name: "Northwind",
        kind: "team",
        address: d.url,
        role: "Owner",
        tint: ["#6E5CF0", "#9B6BE8"],
        kit: "northwind",
        skinDefault: "system",
        starred: true,
        needsYou: false,
        console: true,
        terminal: false,
        counts: {},
        dots: {},
      },
    };

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript((s: unknown) => {
      if (!localStorage.getItem("vyre.session.v1"))
        localStorage.setItem("vyre.session.v1", JSON.stringify({ sessions: { [(s as Any).baseUrl]: s } }));
    }, session);
    await ctx.addInitScript(
      "window.__name = window.__name || ((f) => f); addEventListener('pointerdown', () => { window.__t0 = performance.now(); }, true);",
    );
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, ...LINK });
    let zero = Date.now();
    let log: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      const name = u.pathname.startsWith("/v1/") ? u.pathname.slice(4).replaceAll("/", ".") : u.pathname.slice(-40);
      const at = Date.now() - zero;
      void r.response().then(
        async (res) => {
          const failed = res ? await res.finished().catch((e: unknown) => String(e)) : "no answer";
          log.push(
            `${String(at).padStart(5)}-${String(Date.now() - zero).padEnd(5)} ${name} ${/\.get$/.test(name) ? (r.method() === "GET" ? u.search : (r.postData() ?? "")).slice(0, 90) : ""}${res && res.status() !== 200 ? ` [${res.status()}]` : ""}${failed ? ` (${String(failed).slice(0, 80)})` : ""}`,
          );
        },
        (e: unknown) => log.push(`${String(at).padStart(5)} ${name} failed: ${String(e).slice(0, 80)}`),
      );
    });
    const settle = async (): Promise<void> => {
      // a screen that keeps reading never goes quiet: say so and go on, its idle count shows it
      await page
        .waitForLoadState("networkidle", { timeout: 8000 })
        .catch((e: unknown) => console.log(`SLOW-BUSY ${String(e).slice(0, 80)}`));
      await page.waitForTimeout(700);
    };
    const times: Record<string, number> = {};
    const idle: Record<string, number> = {};
    const press = async (key: string, target: string, ready: string, hover = 0, twice = false): Promise<void> => {
      const el = page.locator(target).first();
      if (hover > 0) {
        await el.hover();
        await page.waitForTimeout(hover);
      }
      zero = Date.now();
      log = [];
      if (twice) await el.dblclick();
      else await el.click();
      const ms = await page
        .waitForFunction(
          (sel: string) => {
            // a place kept hidden behind the one on screen may still say it is loading: only what is seen counts
            const seen = (e: Element): boolean =>
              e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
            const there = sel.startsWith("text:")
              ? Array.from(document.querySelectorAll("body *")).some(
                  (e) => e.childElementCount === 0 && e.textContent!.includes(sel.slice(5)) && seen(e),
                )
              : Array.from(document.querySelectorAll(sel)).some(seen);
            const waiting = Array.from(
              document.querySelectorAll(
                '[data-loading],[data-swap],[data-testid$="-loading"],[data-testid="file-viewer-getting"]',
              ),
            ).some(seen);
            return there && !waiting ? performance.now() - (window as Any).__t0 : false;
          },
          ready,
          { timeout: 20_000, polling: "raf" },
        )
        .then((h) => h.jsonValue() as Promise<number>)
        .catch(async () => {
          await page.screenshot({ path: path.join(os.tmpdir(), "slow-fail.png") });
          console.log(
            `SLOW-FAIL ${key} ${await page.evaluate(() =>
              Array.from(document.querySelectorAll("[data-testid]"))
                .map((e) => e.getAttribute("data-testid"))
                .slice(0, 200)
                .join(" "),
            )}`,
          );
          return -1;
        });
      times[key] = Math.round(ms as number);
      await settle();
      const before = log.length;
      await page.waitForTimeout(4000);
      idle[key] = log.slice(before).filter((l) => !l.includes("vault.key") && !l.includes("vault/key")).length;
      console.log(
        `SLOW ${key} drawn ${times[key]} ms, ${idle[key]} requests in 4 idle seconds\n${log.sort().join("\n")}`,
      );
    };

    await page.goto(`${d.url}/chats`, { waitUntil: "commit" });
    await page.waitForSelector('[data-testid^="row-ch:"]', { timeout: 40_000 });
    await settle();
    await page.waitForTimeout(3000);
    console.log(`SLOW-BOOT requests\n${log.sort().join("\n")}`);
    console.log(
      `SLOW-IDS ${await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid^="row-"],[data-testid^="rail-"]'))
          .map((e) => e.getAttribute("data-testid"))
          .join(" "),
      )}`,
    );
    for (const round of ["first", "again"]) {
      await press(
        `${round}.files`,
        '[data-testid="rail-files"]',
        '[data-testid="files-list"],[data-testid="file-viewer"]',
      );
      // coming back to Files shows the file that was open: the list is one press back
      if (round === "again") {
        await page.locator('[data-testid="files-crumb-root"]').first().click();
        await settle();
      }
      await press(
        `${round}.file`,
        '[data-testid^="row-line:file:"] >> nth=2',
        '[data-testid="file-viewer"]',
        200,
        true,
      );
      await press(`${round}.chats`, '[data-testid="rail-chats"]', '[data-testid="chats-sidebar"]');
      await press(`${round}.project`, '[data-testid^="row-pj:"]', '[data-testid="project-page"]', 200);
      await press(`${round}.chat`, `[data-testid^="row-ch:"] >> text=deliveries`, "text:Line 12 in deliveries", 200);
    }
    console.log(`SLOW-TIMES ${JSON.stringify(times)}`);
    console.log(`SLOW-IDLE ${JSON.stringify(idle)}`);
    // a press that was not drawn at all reads -1
    for (const [key, ms] of Object.entries(times))
      assert.ok(
        ms >= 0 && ms <= BUDGET[key.split(".")[1]!]!,
        `${key} took ${ms} ms, its budget is ${BUDGET[key.split(".")[1]!]} ms: ${JSON.stringify(times)}`,
      );
  } finally {
    await browser.close();
    await stop(d);
  }
});
