// Guard (data): chrome_upload in a real browser puts the file into the page's upload box, the page's own form sends it, and nothing goes to a page on another site than the one asked about.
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

const ONE = `<form method=post action=/take enctype=multipart/form-data><label for=cv>Resume</label><input id=cv type=file name=cv style=display:none><button type=button onclick=cv.click()>Choose file</button><button>Apply</button></form><p id=said></p><script>cv.onchange=()=>said.textContent="picked "+cv.files[0].name</script>`;
const TWO = `<label>Resume <input type=file></label><label>Letter <input type=file></label>`;

test("real browser: a file goes into the page's upload box and leaves with its form", { skip: !bin }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-"));
  const shim = path.join(dir, "bin");
  fs.mkdirSync(shim);
  fs.writeFileSync(path.join(shim, "chromium"), `#!/bin/sh\nexec ${bin} --no-sandbox "$@"\n`, { mode: 0o755 });
  const was = process.env["PATH"];
  process.env["PATH"] = `${shim}:${was}`;
  let took = "";
  const srv = http.createServer((q, r) => {
    const parts: Buffer[] = [];
    q.on("data", (c: Buffer) => parts.push(c));
    q.on("end", () => {
      if (q.url === "/take") took = Buffer.concat(parts).toString("latin1");
      r.setHeader("content-type", "text/html").end(q.url === "/two" ? TWO : q.url === "/none" ? "<p>hi</p>" : ONE);
    });
  });
  await new Promise<void>((d) => srv.listen(0, "127.0.0.1", d));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const m = createProfileManager({ root: path.join(dir, "root"), extensionDir: null, log: () => {}, now: () => 1e6, idleMs: 1e12, launch: () => launchChrome(null, path.join(dir, "p"), null, () => {}, { headless: true, pipe: true }) });
  t.after(async () => {
    await m.stopAll();
    process.env["PATH"] = was;
    srv.close();
    srv.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = (tool: string, args: Record<string, unknown> = {}) => m.tool({ profileId: "agt_dex", tool, args, timeoutMs: 8000 });
  // larger than one piece of the line to browserd, with every byte value
  const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 256));
  const file = { name: "Dana resume.pdf", mime: "application/pdf", data: bytes.toString("base64") };

  await call("chrome_open", { url: `${base}/one`, newTab: true });
  await assert.rejects(call("chrome_upload", { ...file, site: "example.com" }), /The tab is on 127\.0\.0\.1, not example\.com\. Nothing was uploaded/);
  const put = await call("chrome_upload", { ...file, site: "127.0.0.1" });
  assert.deepEqual({ ok: put["ok"], name: put["name"], size: put["size"], field: put["field"] }, { ok: true, name: file.name, size: bytes.length, field: "Resume" });
  assert.equal((await call("chrome_eval", { expression: "said.textContent", cleared: "pay" }))["result"], `picked ${file.name}`, "the page's own change handler ran");
  const snap = String((await call("chrome_snapshot"))["tree"]);
  const apply = /"Apply" \[ref=(e\d+)\]/.exec(snap)?.[1];
  await call("chrome_click", { ref: apply, cleared: "pay" });
  await call("chrome_wait", { until: "time", value: "800" });
  assert.ok(took.includes(`filename="${file.name}"`) && took.includes("Content-Type: application/pdf"), "the form carried the file");
  assert.ok(took.includes(bytes.toString("latin1")), "every byte arrived as it was");

  await call("chrome_open", { url: `${base}/two` });
  const which = await call("chrome_upload", { ...file, site: "127.0.0.1" }).then(() => "", (e: Error) => e.message);
  const ref = /(e\d+) \(Letter\)/.exec(which)?.[1];
  assert.ok(ref, which);
  assert.equal((await call("chrome_upload", { ...file, site: "127.0.0.1", ref }))["field"], "Letter");

  await call("chrome_open", { url: `${base}/none` });
  await assert.rejects(call("chrome_upload", { ...file, site: "127.0.0.1" }), /no upload box/);
});
