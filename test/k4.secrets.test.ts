// Law K4, part one: a planted value is never in a process, file, model request or record on the API and CLI paths (the named exception and the terminal are in k4.terminal.test.ts). Shared: k4-helpers.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import os from "node:os";
import path from "node:path";
import { createFillAuthorizer } from "../agent/src/drivers/open/fill-authorizer.ts";
import { createFillLauncher } from "../agent/src/drivers/open/fill-launcher.ts";
import type { Lookup, ValueSource } from "../agent/src/vault-use/index.ts";
import { createEgressProxy } from "../sandbox/src/index.ts";
import type { EgressEvent } from "../sandbox/src/index.ts";
import { createEdgeCa } from "../sandbox/src/egress-ca.ts";
import type { SecretEdge } from "../sandbox/src/egress-secrets.ts";
import { spawnCli } from "../modules/engine/session.ts";
import type { SandboxPlan } from "../modules/engine/sandbox.ts";
import { SECRET, holds, ITEM, HANDLE, WHO, source, stored, keep, reportMiss } from "./k4-helpers.ts";

test("K4 api path: the key is in the provider request's header only; the body, the used record and every report lack it", async () => {
  const seen: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ headers: req.headers, body });
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const used: unknown[] = [];
    const authorize = createFillAuthorizer({ source, reportMiss, who: WHO, onUsed: (u) => used.push(u) });
    const headers = await authorize(
      { ref: HANDLE, driver: "anthropic", kind: "api_key", payer: "usr_k4" } as never,
      "anthropic",
    );
    const modelBody = JSON.stringify({ model: "m", messages: [{ role: "user", content: "hello" }] });
    await fetch(`http://127.0.0.1:${port}/v1/messages`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: modelBody,
    });
    assert.equal(seen.length, 1);
    assert.equal(
      Object.values(seen[0]!.headers).some((v) => String(v).includes(SECRET)),
      true,
      "the provider is given the key: that is what the path is for",
    );
    assert.equal(holds(seen[0]!.body), false, "the model request body never holds the key");
    keep(used);
    assert.equal(holds(stored.join("\n")), false, "no stored record holds the key");
  } finally {
    server.close();
  }
});

// ---- path 3: a CLI engine's process. What the process holds (environment, files) is what an agent can read. The chain is the real one: the fill launcher, spawnCli, a proxy that holds the key at the edge.

/** Every file under a folder, read as text. */
function everyFileIn(dir: string): string {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, n.name);
      if (n.isDirectory()) walk(f);
      else out.push(fs.readFileSync(f, "utf8"));
    }
  };
  walk(dir);
  return out.join("\n");
}

const HOST = "api.example.net";
const NOHOSTS = "#K4_Nohosts.key";
const lookup = source.lookup.bind(source);
const sourceWithHosts: ValueSource = {
  async lookup(handle, who): Promise<Lookup> {
    if (handle === NOHOSTS)
      return { kind: "value", itemId: "vit_k4nohosts", value: SECRET, spaceOnly: false, injectIntoDeployments: false };
    const r = await lookup(handle, who);
    return r.kind === "value" ? { ...r, allowedHosts: [HOST] } : r;
  },
};

/** The real world behind the proxy: a TLS server of its own authority that records the header the key arrives in. */
async function realWorld(): Promise<{ port: number; ca: string; keyHeaders: string[]; close(): void }> {
  const ca = createEdgeCa("The real world");
  tls.setDefaultCACertificates([...tls.getCACertificates("default"), ca.pem]);
  const keyHeaders: string[] = [];
  const server = https.createServer({ SNICallback: (n, cb) => cb(null, ca.contextFor(n)) }, (req, res) => {
    keyHeaders.push(String(req.headers["x-api-key"]));
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as net.AddressInfo).port, ca: ca.pem, keyHeaders, close: () => server.close() };
}

/** A sandbox plan whose per-turn wall is a real egress proxy holding what spawnCli gives it. The wrapper hands the process the proxy's address, as the real sandboxes do. */
function planWith(world: { port: number; ca: string }, data: string) {
  const state: { port: number; events: EgressEvent[]; edge?: SecretEdge } = { port: 0, events: [] };
  const plan = {
    sandbox: { kind: "seatbelt", proxyPort: 0 },
    dataDir: data,
    egressHosts: [HOST],
    openWall: async (_e: unknown, _w: unknown, secrets?: SecretEdge) => {
      const proxy = createEgressProxy({
        allow: [HOST],
        lookup: async () => ["203.0.113.10"],
        connect: async () => net.connect(world.port, "127.0.0.1"),
        ...(secrets ? { secrets } : {}),
        onEvent: (e) => state.events.push(e),
      });
      state.port = (await proxy.listen()).port;
      if (secrets) state.edge = secrets;
      return { sandbox: { kind: "seatbelt", proxyPort: state.port }, close: () => proxy.close() };
    },
  } as unknown as SandboxPlan;
  const wrapOf = () => (argv: readonly string[]) => [
    "env",
    `HTTPS_PROXY=http://127.0.0.1:${state.port}`,
    "NODE_USE_ENV_PROXY=1",
    ...argv,
  ];
  return { plan, wrapOf, state };
}

test("K4 holds for keys, cli path: a CLI engine's process holds no value in its environment or its folder, and still reaches its host with the key", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "k4-cli-"));
  const work = path.join(data, "work");
  fs.mkdirSync(work);
  const world = await realWorld();
  try {
    const { plan, wrapOf, state } = planWith(world, data);
    const fill = createFillLauncher({
      inner: { spawn: (spec) => spawnCli(plan, spec, spec.argv, { wrapOf: wrapOf as never }) },
      source: sourceWithHosts,
      reportMiss,
      who: WHO,
      env: { K4_API_KEY: HANDLE },
      keysAtEdge: true,
      onUsed: (u) => keep(u),
    });
    // the process looks at itself (its environment as the kernel holds it), then calls its host the way a CLI does
    const script = `const fs=require("fs");let kern="";try{kern=fs.readFileSync("/proc/self/environ","utf8")}catch{}
      fs.writeFileSync("seen-env.json",JSON.stringify({env:process.env,kern}));
      fetch("https://${HOST}/v1/x",{headers:{"x-api-key":process.env.K4_API_KEY}}).then(r=>{console.log("status "+r.status)},e=>{console.log("failed "+e.cause?.code)});`;
    const proc = await fill.spawn({
      argv: [process.execPath, "-e", script],
      cwd: work,
      env: { PATH: process.env["PATH"] ?? "" },
    });
    let out = "";
    for await (const c of proc.stdout) out += c;
    await proc.exited;
    keep(out);
    assert.match(out, /status 200/, "the engine reached its host");
    assert.deepEqual(world.keyHeaders, [SECRET], "and the host received the key, put in by the proxy");
    assert.equal(
      holds(everyFileIn(work)),
      false,
      "the process's environment (as it saw it, and as the kernel holds it) and its folder lack the value",
    );
    assert.match(everyFileIn(work), /vyre_ph_[0-9a-f]{32}/, "it held a placeholder instead");
    assert.equal(
      holds(stored.join("\n") + JSON.stringify(state.events)),
      false,
      "no stored record or egress event holds the value",
    );
    assert.deepEqual(
      state.events.filter((e) => e.secret).map((e) => e.secret),
      [{ itemId: ITEM, action: "filled", method: "GET" }],
    );
  } finally {
    world.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("K4 holds for keys, cli path: a key whose item names no hosts is refused for a sandboxed engine, with the field to set, and no process starts", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "k4-cli-"));
  const world = await realWorld();
  try {
    const { plan, wrapOf } = planWith(world, data);
    let started = 0;
    const fill = createFillLauncher({
      inner: { spawn: (spec) => ((started += 1), spawnCli(plan, spec, spec.argv, { wrapOf: wrapOf as never })) },
      source: sourceWithHosts,
      reportMiss,
      who: WHO,
      env: { K4_API_KEY: NOHOSTS },
      keysAtEdge: true,
    });
    await assert.rejects(
      () => fill.spawn({ argv: [process.execPath, "-e", "0"], cwd: data, env: {} }),
      /no allowed hosts.*Allowed hosts/,
    );
    assert.equal(started, 0);
  } finally {
    world.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("K4 holds for keys, cli path: where the sandbox has no wall of its own to hold the key, the engine does not start and the key is not put in its environment", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "k4-cli-"));
  try {
    const seenEnv: Array<Record<string, string>> = [];
    const fill = createFillLauncher({
      inner: {
        spawn: (spec) =>
          spawnCli(
            { sandbox: { kind: "seatbelt", proxyPort: 1 }, dataDir: data, egressHosts: [] } as never,
            spec,
            spec.argv,
            {
              wrapOf: (() => (argv: readonly string[]) => (seenEnv.push({}), argv)) as never,
            },
          ),
      },
      source: sourceWithHosts,
      reportMiss,
      who: WHO,
      env: { K4_API_KEY: HANDLE },
      keysAtEdge: true,
    });
    await assert.rejects(() => fill.spawn({ argv: [process.execPath, "-e", "0"], cwd: data, env: {} }), /network edge/);
    assert.equal(seenEnv.length, 0, "nothing was launched");
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("the mark of a server sign-in is not a key: a sandboxed engine starts with it, gets no key proxy for it and nothing it prints is blanked", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "k4-mark-"));
  const got: { env?: Record<string, string>; edge?: unknown } = {};
  const launcher = createFillLauncher({
    inner: {
      async spawn(spec) {
        got.env = spec.env;
        got.edge = spec.edge;
        return {
          stdin: { write() {}, end() {} },
          stdout: (async function* () {
            yield Buffer.from("step 1 of 1\n");
          })(),
          stderr: (async function* () {})(),
          kill() {},
          exited: Promise.resolve(0),
        } as never;
      },
    },
    source: {
      async lookup() {
        return { kind: "value", value: "claude-on-server", itemId: ITEM } as never;
      },
    },
    reportMiss,
    who: WHO,
    env: { VYRE_SERVER_SIGNIN: HANDLE },
    keysAtEdge: true,
  });
  try {
    const proc = await launcher.spawn({ argv: ["claude"], env: {}, cwd: data } as never);
    const said: string[] = [];
    for await (const c of proc.stdout as AsyncIterable<Buffer | string>) said.push(String(c));
    assert.equal(got.env?.["VYRE_SERVER_SIGNIN"], "claude-on-server");
    assert.equal(got.edge, undefined);
    assert.equal(said.join(""), "step 1 of 1\n");
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});
