// @reads /images/space-browser/browserd/main.ts
// The agent's browser as the program it really is (browserd/main.ts) with a real Chrome, asked over its own socket, and a person at its live view: opens, uses and closes tabs, and can not after giving back.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const cache = path.join(os.homedir(), ".cache", "ms-playwright");
const bin = (fs.existsSync(cache) ? fs.readdirSync(cache) : [])
  .filter((d) => d.startsWith("chromium_headless_shell-"))
  .map((d) => path.join(cache, d, "chrome-headless-shell-linux64", "chrome-headless-shell"))
  .find((f) => fs.existsSync(f));
const MAIN = new URL("../../../images/space-browser/browserd/main.ts", import.meta.url).pathname;
type Told = { t: string; seq?: number; reason?: string; tabs?: Array<{ id: string; title: string; front: boolean }> };

async function until<T>(f: () => T | undefined | false | Promise<T | undefined | false>, what: () => string): Promise<T> {
  const late = Date.now() + 10_000;
  for (;;) {
    const got = await f();
    if (got) return got;
    if (Date.now() > late) throw new Error(`no ${what()}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const freePort = async (): Promise<number> => {
  const s = net.createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const { port } = s.address() as AddressInfo;
  await new Promise((ok) => s.close(ok));
  return port;
};

test("real browser: a person opens, uses and closes the agent's tabs in the live view, and can not once the controls are given back", { skip: !bin }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browserd-"));
  fs.writeFileSync(path.join(dir, "chromium"), `#!/bin/sh\nexec ${bin} --no-sandbox "$@"\n`, { mode: 0o755 });
  const socket = path.join(dir, "s.sock");
  let said = "";
  const p = spawn(process.execPath, [MAIN], {
    env: { PATH: `${dir}:${process.env["PATH"]}`, HOME: dir, VYRE_BROWSER_ROOT: path.join(dir, "root"), VYRE_BROWSERD_SOCKET: socket, VYRE_STREAM_PORT: String(await freePort()), VYRE_START_PORT: String(await freePort()) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  p.stderr.on("data", (d: Buffer) => (said += d.toString()));
  const ended = new Promise<void>((ok) => p.on("exit", () => ok()));
  t.after(async () => {
    p.kill("SIGTERM");
    await ended;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  await until(() => said.includes("control socket"), () => `start: ${said}`);
  const ctl = (action: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((ok, no) => {
      let buf = "";
      const c = net.connect(socket, () => c.write(JSON.stringify({ action, args: { profileId: "agt_dex", ...args } }) + "\n"));
      c.on("data", (d) => (buf += d.toString()));
      c.on("error", no);
      c.on("end", () => {
        const r = JSON.parse(buf) as { ok: boolean; result: Record<string, unknown> };
        return r.ok ? ok(r.result) : no(new Error(buf));
      });
    });

  await ctl("takeover", { personId: "usr_dana" });
  const ws = new WebSocket(String((await ctl("stream", { personId: "usr_dana" }))["ws"]));
  t.after(() => ws.close());
  const msgs: Told[] = [];
  ws.addEventListener("message", (e) => typeof e.data === "string" && msgs.push(JSON.parse(e.data) as Told));
  await until(() => ws.readyState === WebSocket.OPEN, () => "socket");
  const all = (): string => `${JSON.stringify(msgs)} ${said}`;
  const now = (): string[] => msgs.findLast((m) => m.t === "tabs")?.tabs?.map((x) => x.id) ?? [];
  let seq = 0;
  const ask = async (m: Record<string, unknown>): Promise<Told> => {
    const mine = ++seq;
    ws.send(JSON.stringify({ t: "tab", ...m, seq: mine }));
    return until(() => msgs.find((x) => x.seq === mine && (x.t === "ack" || x.t === "refused")), () => `answer to ${JSON.stringify(m)}: ${all()}`);
  };
  await until(() => now().length === 1, () => `first tab: ${all()}`);
  const [first] = now() as [string];

  assert.equal((await ask({ do: "new" })).t, "ack");
  const [second] = now() as [string];
  assert.deepEqual(now(), [second, first]);
  assert.notEqual(second, first);
  assert.equal((await ask({ do: "use", id: first })).t, "ack");
  assert.deepEqual(now(), [first, second]);
  assert.equal((await ask({ do: "close", id: first })).t, "ack");
  assert.deepEqual(now(), [second]);
  assert.equal((await ask({ do: "close", id: second })).t, "ack");
  const [fresh, ...more] = now() as [string];
  assert.deepEqual(more, []);
  assert.ok(fresh && fresh !== first && fresh !== second, "the last one closed leaves a fresh tab");
  const open = async (): Promise<Array<{ url: string }>> => (await ctl("tool", { tool: "chrome_tabs", args: { action: "list" }, by: "person" }))["tabs"] as Array<{ url: string }>;
  assert.match((await open())[0]!.url, /\/start$/);

  await ctl("give_back");
  assert.equal((await ask({ do: "new" })).t, "refused");
  assert.equal((await open()).length, 1);
});
