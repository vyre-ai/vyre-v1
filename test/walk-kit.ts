// A new company on a real server with the 2.0 page in a real browser: what the walks of a new owner share. The owner claims the company on the page, and the company's AI is a scripted stand-in at the engine's own door.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import type { SeamFetch } from "../host/src/seams/index.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import type { Page } from "playwright-core";
import type { OpenSession } from "../agent/src/turn-engine/types.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { fakePlatform } from "../host/src/platform/index.ts";
import { claimOnEdge, edge } from "../apps/app/tests/real-app-harness.test.ts";
import { KEY, call, connect } from "./support/live.ts";
import { ownAgent } from "../fixtures/own-agent.ts";
import { browserOrSkip } from "./support/mail-browser.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const PASSWORD = "correct horse battery 9";
const HOUR = 3_600_000;

export interface Walk {
  page: Page;
  origin: string;
  /** what the server holds, asked as the signed-in owner */
  ask<T>(cap: string, input: Record<string, unknown>): Promise<T>;
  /** a picture for a person to look at, only when SHOTS names a folder */
  shot(name: string): Promise<void>;
  /** where the company holds this text in the open, the file and for a database the table: a secret must be in none */
  stored(text: string): string[];
  /** the running server itself, to set up what no screen can make, such as a computer that has reported in */
  daemon: Daemon;
}

/** Runs `steps` as the owner of a company made a moment ago, signed in on the 2.0 page. `model` connects an AI that answers with it. */
export async function newOwner(t: TestContext, o: { size: { width: number; height: number }; model?: OpenSession; /** connects an AI run by this stand-in program, the way the engine runs a real one */ cli?: unknown; /** a stand-in for the outside services an app connects to */ network?: unknown; /** a stand-in for the company's own calls out, such as a sign-in with an AI provider; without it they reach the internet */ outside?: SeamFetch; /** the network under ctx.http, a provider's own API */ http?: unknown }, steps: (w: Walk) => Promise<void>): Promise<void> {
  const env = await browserOrSkip();
  if (typeof env === "string") return t.skip(env);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-walk-"));
  const data = path.join(dir, "space");
  const closers: (() => unknown)[] = [() => fs.rmSync(dir, { recursive: true, force: true })];
  const shots = process.env["SHOTS"];
  try {
    const d = await startDaemon({
      config: loadConfig(["--data-dir", data, "--port", "0", "--space", "spc_walk", "--space-name", "Harbor Co", "--space-kind", "team"], {}, "2.0.0"),
      codeRoot: CODE_ROOT,
      platform: fakePlatform({ os: "linux", hostname: "walk", free: 80e9, commands: { [`findmnt -n -o SOURCE --target ${data}`]: { stdout: "/dev/mapper/vyre\n" }, "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\n" } } }),
      fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve("{}") }),
      intervals: { fast: HOUR, slow: HOUR, encryption: HOUR, commands: HOUR, hooks: HOUR },
      ...(o.model ? { engineOpenSession: o.model, vault: { secret: async () => KEY, signRs256: async () => "" } } : {}),
      ...(o.cli ? { engineCli: o.cli, vault: { secret: async () => KEY, signRs256: async () => "" } } : {}),
      ...(o.network ? { connectorNetwork: o.network } : {}),
      ...(o.outside ? { seams: { fetch: o.outside } } : {}),
      ...(o.http ? { http: o.http } : {}),
    } as Parameters<typeof startDaemon>[0]);
    closers.unshift(() => d.stop());
    const web = await edge(env.dist, d.url);
    closers.unshift(() => web.close());
    const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
    closers.unshift(() => browser.close());
    const page = await (await browser.newContext({ viewport: o.size, reducedMotion: "reduce" })).newPage();
    page.setDefaultTimeout(30_000);
    const broke: string[] = [];
    page.on("pageerror", (e) => broke.push(e.message));
    const shot = async (name: string): Promise<void> => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })));

    const tablesWith = (file: string, text: string): string[] => {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const names = db.prepare("SELECT name FROM sqlite_master WHERE type = ?").all("table").map((r) => String(r["name"]));
        return names.filter((n) => db.prepare(`SELECT * FROM "${n}"`).all().some((r) => Object.values(r).some((v) => (v instanceof Uint8Array ? Buffer.from(v).includes(text) : String(v).includes(text)))));
      } finally {
        db.close();
      }
    };
    const stored = (text: string): string[] =>
      fs.readdirSync(data, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && fs.readFileSync(path.join(f.parentPath, f.name)).includes(text)).map((f) => {
        const main = path.join(f.parentPath, f.name.replace(/-(wal|shm)$/, ""));
        try {
          return main.endsWith(".db") ? `${f.name}: ${tablesWith(main, text).join(", ") || "in no row, only left behind"}` : f.name;
        } catch (e) {
          return `${f.name}: ${String(e)}`;
        }
      });

    await page.goto(claimOnEdge(d.claim!.url, web.origin).replace("/claim/", "/v2/claim/").replace("#", "?welcome=0#"));
    for (const [k, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", PASSWORD], ["cpw2", PASSWORD]] as const) await page.locator(`[data-k=${k}]`).fill(value);
    await page.locator("[data-a=cgo]").click();
    await page.locator("[data-a=csaved]").click();
    await page.locator("[data-a=csaved]").waitFor({ state: "detached" });

    const signed = await call(d, "identity.sign_in", { username: "olivia", password: PASSWORD, deviceName: "Mac", deviceClass: "desktop" });
    assert.equal(signed.status, 200, JSON.stringify(signed.data));
    const mine = new Proxy(d, { get: (x, k) => (k === "token" ? signed.data.session.token : Reflect.get(x, k)) }) as Daemon;
    const ask = async <T>(cap: string, input: Record<string, unknown>): Promise<T> => {
      const r = await call(mine, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data as T;
    };
    await ownAgent(ask);
    if (o.model || o.cli) await connect(mine);
    try {
      await steps({ daemon: d, page, origin: web.origin, ask, shot, stored });
    } catch (e) {
      await shot("failed");
      const seen = await page.locator("body").innerText().catch(() => "no page");
      t.diagnostic(`the page at the failure, ${page.url()}: ${seen.replace(/\s+/g, " ").slice(0, 1500)}`);
      throw e;
    }
    assert.deepEqual(broke, [], "no page errors");
  } finally {
    for (const close of closers) await close();
  }
}
