// @heavy docker
// run_script's program on real bubblewrap: it speaks the line protocol, sees no key of the server's, cannot read the saved runs or the server user's home, cannot write outside its own empty folder and
// has no network. Runs only with VYRE_HEAVY_DOCKER=1; with it on, a missing bwrap fails the test.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createScriptHost } from "../script-host.ts";
import { defaultSandbox } from "../sandbox-default.ts";
import { ctx } from "../../../agent/src/tools/harness.ts";

const skip: string | false = process.env["VYRE_HEAVY_DOCKER"] === "1" ? false : "needs VYRE_HEAVY_DOCKER=1";
const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-script-hv-")));
fs.chmodSync(data, 0o755);
const HOME_SECRET = path.join(os.homedir(), `.vyre-script-hv-${process.pid}`);
let close: (() => Promise<void>) | undefined;
after(async () => {
  await close?.();
  fs.rmSync(HOME_SECRET, { force: true });
  fs.rmSync(data, { recursive: true, force: true });
});

test("the script's program runs in the wall with no keys, no saved runs, no home and no network", { skip }, async () => {
  const sandbox = await defaultSandbox({ dataDir: data });
  close = () => sandbox.close();
  const host = createScriptHost({ dataDir: () => data, plan: async () => sandbox.plan }, () => 1);
  const who = ctx({ thread: { threadId: "thr_one", kind: "chat", planMode: false } });
  fs.writeFileSync(HOME_SECRET, "home-secret\n");
  host.save(who, { id: host.idFor(who, "x"), source: "x", steps: [] });
  process.env["DAEMON_ONLY_SECRET"] = "daemon-secret";

  const probe = `
    const fs = process.getBuiltinModule("fs");
    const tryIt = (f) => { try { return String(f()); } catch (e) { return "no"; } };
    const got = await tool("echo", { n: 1 });
    let net = "no";
    try { await fetch("https://example.com", { signal: AbortSignal.timeout(3000) }); net = "yes"; } catch { net = "no"; }
    return {
      got,
      env: process.env.DAEMON_ONLY_SECRET ?? "no",
      home: tryIt(() => fs.readFileSync(${JSON.stringify(HOME_SECRET)}, "utf8")),
      saved: tryIt(() => fs.readdirSync(${JSON.stringify(path.join(data, "script-runs"))}).length),
      outside: tryIt(() => { fs.writeFileSync(${JSON.stringify(path.join(data, "planted"))}, "x"); return "wrote"; }),
      net,
    };`;
  const proc = await host.start(who);
  let done: Record<string, unknown> | undefined;
  await proc.send(JSON.stringify({ source: probe }));
  for await (const line of proc.lines) {
    const m = JSON.parse(line) as { t: string; n?: number; value?: Record<string, unknown>; message?: string };
    if (m.t === "call") await proc.send(JSON.stringify({ n: m.n, ok: true, data: "pong" }));
    else if (m.t === "done") done = m.value;
    else assert.fail(m.message);
  }
  proc.kill();
  assert.equal(done?.["got"], "pong");
  assert.equal(done?.["env"], "no");
  assert.equal(done?.["home"], "no");
  assert.equal(done?.["saved"], "no");
  assert.equal(done?.["net"], "no");
  assert.equal(fs.existsSync(path.join(data, "planted")), false);
});
