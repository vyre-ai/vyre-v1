// @heavy docker
// A command with a key at the network edge, on a real tmux, a real curl, a real proxy and real TLS (edge.ts, impl.ts run): the command's environment holds a placeholder and its proxy, curl reaches the
// host with the key put in, and the key is nowhere in the pane, the history or the answer. The container's network is the only thing not here: the proxy listens on this machine's loopback, where a workspace
// would reach it at its network's gateway. Runs only with VYRE_HEAVY_DOCKER=1 (and tmux and curl installed), like tmux.heavy.test.ts.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { createTmuxHost } from "../impl.ts";
import type { Exec, ExecResult } from "../impl.ts";
import { createEdgeProvider } from "../edge.ts";
import { setKeyUseSink } from "../../../sandbox/src/egress-ledger.ts";

setKeyUseSink(() => undefined);
import { createEdgeCa } from "../../../sandbox/src/egress-ca.ts";

const ON = process.env["VYRE_HEAVY_DOCKER"] === "1";
const skip: string | false = ON ? false : "needs VYRE_HEAVY_DOCKER=1";
const SOCK = `vyre-edge-${process.pid}-${Math.random().toString(36).slice(2, 7)}`;
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-edge-")));
const shim = path.join(work, "bin");
fs.mkdirSync(shim);
fs.writeFileSync(path.join(shim, "tmux"), `#!/bin/sh\nexec "$REAL_TMUX" -L ${SOCK} "$@"\n`, { mode: 0o755 });
const REAL_TMUX =
  (process.env["PATH"] ?? "")
    .split(":")
    .map((d) => path.join(d, "tmux"))
    .find((p) => fs.existsSync(p)) ?? "/usr/bin/tmux";
const ENV: NodeJS.ProcessEnv = {
  PATH: `${shim}:${process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin"}`,
  REAL_TMUX,
  HOME: work,
  TERM: "xterm-256color",
  SHELL: "/bin/bash",
  LANG: "C.UTF-8",
  PS1: "$ ",
};
const spawnIt = (cmd: string, args: readonly string[], stdin?: string): Promise<ExecResult> =>
  new Promise((resolve) => {
    const p = spawn(cmd, args, { env: ENV, stdio: ["pipe", "pipe", "pipe"] });
    p.stdin.on("error", () => undefined);
    p.stdin.end(stdin ?? "");
    let stdout = "",
      stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", (e) => resolve({ code: 127, stdout, stderr: e.message }));
    p.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
const exec: Exec = (argv, x) => spawnIt(argv[0] as string, argv.slice(1), x?.stdin);
after(async () => {
  if (ON) await spawnIt("tmux", ["kill-server"]);
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

const KEY = `sk-edge-${crypto.randomBytes(24).toString("base64url")}`;

test(
  "a command's key is a placeholder in its environment, curl gets the host's answer with the key put in, and the key is in no screen or history",
  { skip },
  async () => {
    const worldCa = createEdgeCa("The real world");
    tls.setDefaultCACertificates([...tls.getCACertificates("default"), worldCa.pem]);
    const seen: string[] = [];
    const server = https.createServer({ SNICallback: (n, cb) => cb(null, worldCa.contextFor(n)) }, (req, res) => {
      seen.push(String(req.headers["x-api-key"]));
      res.end("the host says hello");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const worldPort = (server.address() as net.AddressInfo).port;
    const provider = createEdgeProvider({
      address: async () => "127.0.0.1",
      networks: async () => [],
      lookup: async () => ["203.0.113.10"],
      connect: async () => net.connect(worldPort, "127.0.0.1"),
    });
    const host = createTmuxHost({ exec, pollMs: 20, oneExec: true, edge: () => provider });
    try {
      await host.open({
        terminalId: "trm_edge1",
        target: { host: "space_server" },
        name: "t",
        cols: 120,
        rows: 30,
        folders: [],
      });
      const out = await host.run("trm_edge1", {
        command: 'curl -s -H "x-api-key: $K" https://api.example.com/v1; echo; echo "K=$K"; echo "proxy=$HTTPS_PROXY"',
        env: {},
        edge: [{ env: "K", itemId: "vit_k", value: KEY, hosts: ["api.example.com"] }],
        timeoutMs: 20_000,
      });
      assert.match(out.output, /the host says hello/);
      assert.match(out.output, /K=vyre_ph_[0-9a-f]{32}/, "the command held a placeholder");
      assert.match(out.output, /proxy=http:\/\/127\.0\.0\.1:\d+/);
      assert.deepEqual(seen, [KEY], "and the host received the key, put in by the command's own proxy");
      assert.equal(out.output.includes(KEY), false);
      const history = await spawnIt("tmux", ["capture-pane", "-p", "-S", "-", "-t", "vyre-trm_edge1"]);
      assert.equal(history.stdout.includes(KEY), false, "the pane and its history never held the key");
      // the proxy is gone with the command
      assert.equal(/127\.0\.0\.1:\d+/.test(out.output) && (await portOpen(out.output)), false);
      // the authority files are removed
      const left = fs.readdirSync("/tmp").filter((f) => f.startsWith(".vyre-edge-"));
      assert.deepEqual(left, [], "the command's authority files were removed");
    } finally {
      server.close();
    }
  },
);

async function portOpen(text: string): Promise<boolean> {
  const m = /proxy=http:\/\/127\.0\.0\.1:(\d+)/.exec(text);
  if (!m) return false;
  return new Promise((resolve) => {
    const s = net.connect(Number(m[1]), "127.0.0.1");
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
  });
}
