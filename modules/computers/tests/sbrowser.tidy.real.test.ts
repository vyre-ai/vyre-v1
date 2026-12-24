// A real browser through the profile manager: after the agent closes the tab it is on, the sleeping one it lands on runs again, not only answers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { launchChrome } from "../../../images/agent-computer/agentd/chrome.ts";
import { createProfileManager } from "../../../images/space-browser/browserd/profiles.ts";

const cache = path.join(os.homedir(), ".cache", "ms-playwright");
const bin = (fs.existsSync(cache) ? fs.readdirSync(cache) : [])
  .filter((d) => d.startsWith("chromium_headless_shell-"))
  .map((d) => path.join(cache, d, "chrome-headless-shell-linux64", "chrome-headless-shell"))
  .find((f) => fs.existsSync(f));

test("real browser: the sleeping tab the agent lands on after a close runs again", { skip: !bin }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tidywake-"));
  const shim = path.join(dir, "bin");
  fs.mkdirSync(shim);
  fs.writeFileSync(path.join(shim, "chromium"), `#!/bin/sh\nexec ${bin} --no-sandbox "$@"\n`, { mode: 0o755 });
  const was = process.env["PATH"];
  process.env["PATH"] = `${shim}:${was}`;
  const srv = http.createServer((q, r) => void r.setHeader("content-type", "text/html").end(`<title>${q.url}</title><p id=n>0</p><script>setInterval(()=>n.textContent=+n.textContent+1,50)</script>`));
  await new Promise<void>((d) => srv.listen(0, "127.0.0.1", d));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  let c: ReturnType<typeof launchChrome> | undefined;
  let now = 1e6;
  const m = createProfileManager({
    root: path.join(dir, "root"),
    extensionDir: null,
    log: () => {},
    now: () => now,
    idleMs: 1e12,
    launch: () => (c = launchChrome(null, path.join(dir, "p"), null, () => {}, { headless: true, pipe: true })),
  });
  t.after(async () => {
    await m.stopAll();
    process.env["PATH"] = was;
    srv.close();
    srv.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = (tool: string, args: Record<string, unknown> = {}) => m.tool({ profileId: "agt_dex", tool, args, timeoutMs: 8000 });
  const a = await call("chrome_open", { url: `${base}/tick`, newTab: true });
  const b = await call("chrome_open", { url: `${base}/two`, newTab: true });
  now += 11 * 60_000;
  await m.sweep();
  await call("chrome_tabs", { action: "close", tabId: b["tabId"] });
  for (const x of await c!.tabs()) if (x.id !== a["tabId"]) await call("chrome_tabs", { action: "close", tabId: x.id });
  await call("chrome_snapshot");
  const s = await c!.attach(String(a["tabId"]));
  const count = async (): Promise<number> => Number((await s.send<{ result: { value: string } }>("Runtime.evaluate", { expression: "n.textContent", returnByValue: true })).result.value);
  const first = await count();
  let later = first;
  const end = Date.now() + 3000;
  while (later <= first && Date.now() < end) later = await count();
  assert.ok(later > first, `the page stood still at ${first}`);
});

test("real browser: text in a page inside a web component keeps its tab", { skip: !bin }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tidyframe-"));
  const shim = path.join(dir, "bin");
  fs.mkdirSync(shim);
  fs.writeFileSync(path.join(shim, "chromium"), `#!/bin/sh\nexec ${bin} --no-sandbox "$@"\n`, { mode: 0o755 });
  const was = process.env["PATH"];
  process.env["PATH"] = `${shim}:${was}`;
  const outer = `<div id=h></div><script>h.attachShadow({mode:"open"}).innerHTML="<iframe srcdoc='<input>'></iframe>";h.shadowRoot.querySelector("iframe").onload=(e)=>{e.target.contentDocument.querySelector("input").value="my long letter";document.title="written"}</script>`;
  const srv = http.createServer((q, r) => void r.setHeader("content-type", "text/html").end(q.url === "/form" ? outer : "<title>other</title>"));
  await new Promise<void>((d) => srv.listen(0, "127.0.0.1", d));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  let c: ReturnType<typeof launchChrome> | undefined;
  const m = createProfileManager({
    root: path.join(dir, "root"),
    extensionDir: null,
    log: () => {},
    now: () => 1e6,
    idleMs: 1e12,
    launch: () => (c = launchChrome(null, path.join(dir, "p"), null, () => {}, { headless: true, pipe: true })),
  });
  t.after(async () => {
    await m.stopAll();
    process.env["PATH"] = was;
    srv.close();
    srv.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = (tool: string, args: Record<string, unknown> = {}) => m.tool({ profileId: "agt_dex", tool, args, timeoutMs: 8000 });
  const form = await call("chrome_open", { url: `${base}/form`, newTab: true });
  const s = await c!.attach(String(form["tabId"]));
  const title = async () => (await s.send<{ result: { value: string } }>("Runtime.evaluate", { expression: "document.title", returnByValue: true })).result.value;
  const end = Date.now() + 3000;
  while ((await title()) !== "written" && Date.now() < end);
  await call("chrome_open", { url: `${base}/two`, newTab: true });
  const rows = await m.tabs("agt_dex");
  assert.equal(rows.find((r) => r.id === form["tabId"])?.stays, "typed");
});

test("real browser: what no field shows any more keeps its tab, and a stuck page holds nothing up", { skip: !bin, timeout: 120_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tidyhard-"));
  const shim = path.join(dir, "bin");
  fs.mkdirSync(shim);
  fs.writeFileSync(path.join(shim, "chromium"), `#!/bin/sh\nexec ${bin} --no-sandbox "$@"\n`, { mode: 0o755 });
  const was = process.env["PATH"];
  process.env["PATH"] = `${shim}:${was}`;
  // each page: `go` puts the cursor where the text goes, `after` moves the form on
  const step = `<div id=r><textarea id=a></textarea></div><script>window.go=()=>a.focus();window.after=()=>{window.saved=a.value;MOVE;r.innerHTML="<input>"}</script>`;
  const pages: Record<string, string> = {
    steps: step.replace("MOVE", ""),
    pushed: step.replace("MOVE", `history.pushState({},"","/pushed?step=2")`),
    design: `<body><p>x</p><script>document.designMode="on";window.go=()=>0</script>`,
    closed: `<div id=h></div><script>h.attachShadow({mode:"closed"}).innerHTML="<textarea>kept</textarea>";window.go=()=>0</script>`,
    closedframe: `<div id=h></div><script>h.attachShadow({mode:"closed"}).innerHTML="<iframe srcdoc='<input value=kept>'></iframe>";window.go=()=>0</script>`,
    empty: `<div id=h></div><input><script>h.attachShadow({mode:"closed"}).innerHTML="<textarea></textarea>";window.go=()=>0</script>`,
    stuck: `<script>window.go=()=>setTimeout(()=>{for(;;);},50)</script>`,
  };
  const srv = http.createServer((q, r) => void r.setHeader("content-type", "text/html").end(pages[q.url!.slice(1).split("?")[0]!] ?? "<title>other</title>"));
  await new Promise<void>((d) => srv.listen(0, "127.0.0.1", d));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  let c: ReturnType<typeof launchChrome> | undefined;
  let now = 1e9;
  const m = createProfileManager({
    root: path.join(dir, "root"),
    extensionDir: null,
    log: () => {},
    now: () => now,
    idleMs: 1e12,
    launch: () => (c = launchChrome(null, path.join(dir, "p"), null, () => {}, { headless: true, pipe: true })),
  });
  t.after(async () => {
    await m.stopAll();
    process.env["PATH"] = was;
    srv.close();
    srv.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = (tool: string, args: Record<string, unknown> = {}) => m.tool({ profileId: "agt_dex", tool, args, timeoutMs: 8000 });
  const ids: Record<string, string> = {};
  for (const name of Object.keys(pages)) {
    const id = (ids[name] = String((await call("chrome_open", { url: `${base}/${name}`, newTab: true }))["tabId"]));
    const s = await c!.attach(id);
    const run = (expression: string) => s.send("Runtime.evaluate", { expression, returnByValue: true });
    await run("window.go()");
    // the loop starts a moment later: a sweep that came first would read an ordinary page and rightly close it
    if (name === "stuck") while (await s.send("Runtime.evaluate", { expression: "1" }, 500).then(() => true, () => false));
    if (name === "steps" || name === "pushed") {
      await s.send("Input.insertText", { text: "my long letter" });
      await run("window.after()");
    }
    s.close();
  }
  await call("chrome_open", { url: `${base}/other`, newTab: true });
  // the stuck page only begins its endless loop 50 ms after go(): on a quiet machine the sweep came first and rightly closed a page that still answered (23 Dec 2026)
  await new Promise((r) => setTimeout(r, 500));
  now += 25 * 60 * 60_000;
  const started = Date.now();
  const sweep = m.sweep();
  await call("chrome_snapshot");
  assert.ok(Date.now() - started < 10_000, `the other tab waited ${Date.now() - started} ms`);
  await sweep;
  const left = new Set((await c!.tabs()).map((x) => x.id));
  const end = Date.now() + 3000;
  while (left.has(ids["empty"]!) && Date.now() < end) {
    left.clear();
    for (const x of await c!.tabs()) left.add(x.id);
  }
  assert.deepEqual(Object.keys(ids).filter((n) => !left.has(ids[n]!)), ["empty"]);
});
