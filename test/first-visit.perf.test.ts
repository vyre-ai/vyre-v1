// HOW MANY FILES THE FIRST VISIT TAKES, and how many times the browser has to wait for one answer before it can ask for the next. With a server 250 ms away every such wait is a quarter of a second in front of an
// empty window: 25 of them in a row and 160 small files made it 21 seconds (24 Dec 2026). Speed is measured elsewhere (test/first-load.perf.test.ts, on a near link, where this does not show); this one counts,
// so a busy machine changes nothing. A real browser with nothing kept opens the web export from the Space's own daemon: to claim a new Space, signed out, signed in on a computer, signed in on a phone.
//   files  scripts and stylesheets asked for until the screen is there
//   waits  the longest row of those where each was asked for only after the one before had arrived; the page itself is the first
// VYRE_APP_DIST names the export (node scripts/app-export.mjs makes it, and counts the same without a browser: scripts/lib/first-visit.mjs). VYRE_FIRSTVISIT_FILES=<a file> writes the numbers and every request into it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeBundle } from "../client/src/crypto/keys.ts";
import { holdKeyOnOwnNode } from "../client/src/gateway/local-key.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { boot, scriptedModel, stop } from "./support/eco-live.ts";

const REPORT = process.env["VYRE_FIRSTVISIT_FILES"];
const note = (line: string): void => (REPORT ? fs.appendFileSync(REPORT, `${line}\n`) : console.log(line));
const FILES_MOST = 10;
/** The page, and everything the page names. */
const WAITS_MOST = 2;

interface Asked {
  url: string;
  /** Fetched ahead by the page, after the screen is up: nobody waits for it. */
  quiet: boolean;
  start: number;
  end: number;
}
/** The longest row of requests that could not overlap: each started after the one before had ended. */
function waitsInARow(list: Asked[]): Asked[] {
  const rows: Asked[][] = [];
  const sorted = list.slice().sort((a, b) => a.start - b.start);
  for (const [i, r] of sorted.entries()) {
    let before: Asked[] = [];
    for (let j = 0; j < i; j++) if (sorted[j]!.end <= r.start && rows[j]!.length > before.length) before = rows[j]!;
    rows.push([...before, r]);
  }
  return rows.reduce((a, b) => (b.length > a.length ? b : a), []);
}

test("the first visit asks for few files and never waits for one after the other", async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    if (process.env["VYRE_REQUIRE_CHROME"] === "1") assert.fail("VYRE_APP_DIST required");
    t.skip("VYRE_APP_DIST required for production browser evidence");
    return;
  }
  const pw = await import("playwright-core");
  const exe = process.env["CHROME_BIN"] || pw.chromium.executablePath();
  assert.ok(fs.existsSync(exe), `a browser is required at ${exe}`);
  const fresh = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-first-visit-")));
  const d = await boot(
    fresh,
    scriptedModel(async function* () {
      /* no model turns in this walk */
    }),
    {
      appDir: path.resolve(dist),
      config: loadConfig(["--data-dir", fresh, "--port", "0", "--space", "spc_fresh", "--space-name", "Load Co"], {}, "1.2.3"),
    },
  );
  const browser = await pw.chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  try {
    let session: Record<string, unknown> = {};
    const visit = async (who: string, address: string, o: { signedIn: boolean; phone: boolean; there: string; after?: boolean }): Promise<string[]> => {
      const ctx = await browser.newContext(o.phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } });
      try {
        if (o.signedIn)
          await ctx.addInitScript((s: { baseUrl?: string }) => localStorage.setItem("vyre.session.v1", JSON.stringify({ sessions: { [s.baseUrl ?? ""]: s } })), session);
        const page = await ctx.newPage();
        const cdp = await ctx.newCDPSession(page);
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 250, downloadThroughput: 3_000_000, uploadThroughput: 625_000 });
        const open = new Map<string, Asked>();
        cdp.on("Network.requestWillBeSent", (e: { requestId: string; timestamp: number; request: { url: string; initialPriority: string } }) => {
          open.set(e.requestId, { url: e.request.url.replace(d.url, ""), quiet: e.request.initialPriority === "VeryLow", start: e.timestamp, end: Infinity });
        });
        cdp.on("Network.loadingFinished", (e: { requestId: string; timestamp: number }) => {
          const r = open.get(e.requestId);
          if (r) r.end = e.timestamp;
        });
        const t0 = Date.now();
        await page.goto(`${d.url}${address}`, { waitUntil: "commit" });
        await page.waitForSelector(o.there, { timeout: 60_000 });
        const ms = Date.now() - t0;
        const all = [...open.values()].filter((r) => r.end !== Infinity && !r.quiet && !r.url.startsWith("data:"));
        const files = all.filter((r) => r.url.startsWith("/_expo/"));
        // the page is the first of the row; what the server answers about people and chats is not a file and is not counted here
        const row = waitsInARow([...all.filter((r) => r.url === address.replace(/#.*/, "")), ...files]);
        const line = `${who}: ${files.length} files, ${row.length} waits in a row for files (${waitsInARow(all).length} with the calls), there after ${ms} ms at 250 ms`;
        note(`FIRST-VISIT ${line}`);
        if (REPORT) {
          const first = Math.min(...all.map((r) => r.start));
          for (const r of all.sort((a, b) => a.start - b.start)) note(`  ${Math.round((r.start - first) * 1000)}-${Math.round((r.end - first) * 1000)} ${r.url.slice(0, 110)}`);
        }
        const wrong: string[] = [];
        if (o.after) {
          // the old screens fetched all their places a few seconds later, 1.4 MB nobody in Vyre 2.0 sees
          await page.waitForTimeout(5000);
          const old = [...open.values()].map((r) => /\/(chats|inbox|records|files|apps|console|old)-[0-9a-f]{32}\.js$/.exec(r.url)?.[1]).filter(Boolean);
          if (old.length) wrong.push(`${who}: fetches the old screens afterwards: ${old.join(", ")}`);
        }
        if (files.length > FILES_MOST) wrong.push(`${line}. At most ${FILES_MOST} files`);
        if (row.length > WAITS_MOST) wrong.push(`${line}. At most ${WAITS_MOST} waits. The row: ${row.map((r) => r.url).join(" , ")}`);
        return wrong;
      } finally {
        await ctx.close();
      }
    };
    // the very first of all: the owner opens the link of a Space nobody owns yet
    const claim = new URL(d.claim!.url);
    const wrong = await visit("claiming a new Space", `${claim.pathname}${claim.search}${claim.hash}`, { signedIn: false, phone: false, there: '[data-testid="v2-surface"] > div > *' });
    const PASSWORD = "first visit password 4417";
    const code = /claim\/([^#]+)/.exec(d.claim!.url)![1]!;
    const spaceId = /s=([^&]+)/.exec(d.claim!.url)![1]!;
    const made = await makeBundle(PASSWORD, "first-visit-recovery-code-1", { spaceId });
    const claimed = await fetch(`${d.url}/v1/identity/claim_owner`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code,
        spaceId,
        displayName: "Maya Chen",
        username: "maya",
        password: PASSWORD,
        deviceName: "visit",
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
    const token = ((await claimed.json()) as { data: { session: { token: string } } }).data.session.token;
    assert.equal(await holdKeyOnOwnNode(d.url, token, made.personKey), true);
    const call = async <T>(cap: string, input: unknown): Promise<T> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(input),
      });
      return ((await r.json()) as { data: T }).data;
    };
    session = {
      baseUrl: d.url,
      token,
      personId: (await call<{ principal: { id: string } }>("identity.whoami", {})).principal.id,
      marker: (await call<{ space: { fingerprint: string } }>("spaces.get", {})).space.fingerprint,
      def: { spaceId, name: "Load Co", kind: "team", address: d.url, role: "Owner", tint: ["#6E5CF0", "#9B6BE8"], kit: "northwind", skinDefault: "system", starred: true, needsYou: false, console: true, terminal: false, counts: {}, dots: {} },
    };

    wrong.push(
      ...(await visit("signed out", "/", { signedIn: false, phone: false, there: '[data-testid="v2-surface"] input[type="password"]' })),
      ...(await visit("signed in on a computer", "/", { signedIn: true, phone: false, after: true, there: '[data-testid="v2-surface"] > div > *' })),
      ...(await visit("signed in on a phone", "/", { signedIn: true, phone: true, there: '[data-testid="v2-surface"] > div > *' })),
    );
    assert.deepEqual(wrong, []);
  } finally {
    await browser.close();
    await stop(d);
  }
});
