// A page goes to the browser service in pieces, because one call to it holds about 120 KB and a page with pictures is bigger (sbrowser/docker.ts pageTool).
import test from "node:test";
import assert from "node:assert/strict";
import type { DockerApi } from "../../../sandbox/src/docker.ts";
import { createDockerSpaceBrowser } from "../sbrowser/docker.ts";

test("a page bigger than one call arrives whole, every call within the limit, then opens", async () => {
  const calls: { action: string; body: Record<string, string> }[] = [];
  const api = {
    containerRunning: async () => true,
    async exec(_name: string, c: { cmd: string[] }) {
      assert.ok(c.cmd[2]!.length <= 125_000, "one call is within the limit");
      calls.push({ action: c.cmd[1]!, body: JSON.parse(c.cmd[2]!) as Record<string, string> });
      return { exitCode: 0, stdout: c.cmd[1] === "page" ? '{"tabId":"t1"}' : "{}", stderr: "" };
    },
  } as unknown as DockerApi;
  const browser = createDockerSpaceBrowser({ api, image: "i" });
  const files = { "index.html": "PGgxPg==", "big.png": "QUJD".repeat(100_000), "empty.css": "" };
  const r = await browser.pageTool!({ key: "agt:job", tool: "chrome_open", args: {}, files, entry: "index.html", timeoutMs: 60_000 });
  assert.equal(r["tabId"], "t1");
  const open = calls.at(-1)!;
  assert.equal(open.action, "page");
  assert.equal(open.body["entry"], "index.html");
  const got: Record<string, string> = {};
  for (const c of calls.slice(0, -1)) {
    assert.equal(c.action, "pagePut");
    assert.equal(c.body["upload"], open.body["upload"]);
    got[c.body["name"]!] = (got[c.body["name"]!] ?? "") + c.body["data"]!;
  }
  assert.deepEqual(got, files);
  calls.length = 0;
  await browser.pageTool!({ key: "agt:job", tool: "chrome_snapshot", args: {}, timeoutMs: 60_000 });
  await browser.pageEnd!("agt:job");
  assert.deepEqual(calls.map((c) => c.action), ["page", "pageEnd"]);
});
