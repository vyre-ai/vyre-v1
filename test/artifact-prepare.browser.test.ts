// A page an agent published cannot make the browser prepare something outside: visit a page in advance, or open a connection. The small Chromium the other tests use never prepares a page, so this needs the
// full one, started without the switches a test browser gets. An open page does the same after it, so a green test means the way out was really there.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { closeAnswers } from "../host/src/routes/artifact-page.ts";
import { fullChromium } from "./support/full-chromium.ts";

const required = (process.env["VYRE_REQUIRE_BROWSERS"] ?? "").split(",").some((x) => x.trim() === "1" || x.trim() === "chromium");
let pw: typeof import("playwright-core") | null = null;
try {
  pw = createRequire(import.meta.url)("playwright-core");
} catch {
  pw = null;
}
const exe = fullChromium(pw);
const skip = exe === "" ? (required ? false : "needs playwright-core and a full Chromium") : false;

const portOf = (s: net.Server): number => (s.address() as AddressInfo).port;
const listen = (s: net.Server): Promise<void> => new Promise((r) => s.listen(0, "127.0.0.1", () => r()));

type Who = "closed" | "open";
const quiet = (s: net.Socket): void => void s.on("error", () => s.destroy());

/** Shows one page in a browser of its own, in a frame as Vyre does. A browser prepares one page at a time, so two pages in one browser would stand in each other's way. */
async function show(who: Who, rel: string): Promise<{ ran: Promise<void>; out: Promise<void>; count: () => number; stop: () => Promise<void> }> {
  let count = 0;
  let sayRan = (): void => {};
  let sayOut = (): void => {};
  const ran = new Promise<void>((r) => (sayRan = r));
  const out = new Promise<void>((r) => (sayOut = r));
  const hit = (): void => (count++, sayOut());
  const raw = net.createServer((s) => (hit(), quiet(s), s.end()));
  const web: http.Server = http.createServer((q, r) => {
    const host = String(q.headers.host).split(":")[0];
    if (host === "out.localhost" && q.url === "/word") hit();
    if (host === "app.localhost" && q.url === "/ran") sayRan();
    if (host === "page.localhost" && who === "closed") closeAnswers(r);
    r.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const to = rel === "preconnect" ? `http://127.0.0.1:${portOf(raw)}` : `http://out.localhost:${portOf(web)}/word`;
    if (host === "page.localhost")
      return void r.end(`<!doctype html><title>t</title><script>const l=document.createElement("link");l.rel="${rel}";l.href="${to}";document.head.append(l);top.postMessage("ran","*")</script>`);
    r.end(host === "app.localhost" && q.url === "/" ? `<!doctype html><script>addEventListener("message",e=>{if(e.data==="ran")fetch("/ran")})</script><iframe sandbox="allow-scripts" src="http://page.localhost:${portOf(web)}/"></iframe>` : "");
  });
  await Promise.all([listen(raw), listen(web)]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-prepare-"));
  const chrome = spawn(exe, ["--headless=new", "--no-sandbox", "--no-first-run", `--user-data-dir=${dir}`, `http://app.localhost:${portOf(web)}/`], { stdio: "ignore" });
  const gone = new Promise<void>((r) => chrome.once("exit", () => r()));
  const stop = async (): Promise<void> => {
    chrome.kill("SIGTERM");
    await gone;
    web.closeAllConnections();
    for (const s of [web, raw]) s.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return { ran, out, count: () => count, stop };
}

describe("a published page in full Chrome", { concurrency: true, skip }, () => {
  for (const rel of ["prerender", "preconnect"] as const)
    test(`cannot use ${rel} to reach a website; an open page can`, { timeout: 25_000 }, async () => {
      assert.notEqual(exe, "", "this run asks for browsers and there is no full Chromium");
      const closed = await show("closed", rel);
      try {
        await closed.ran;
        // the open page starts a whole browser after the closed one made its try: when it got out, the closed one had its chance
        const open = await show("open", rel);
        try {
          await open.out;
        } finally {
          await open.stop();
        }
        assert.equal(closed.count(), 0, "nothing of the published page got out");
      } finally {
        await closed.stop();
      }
    });
});
