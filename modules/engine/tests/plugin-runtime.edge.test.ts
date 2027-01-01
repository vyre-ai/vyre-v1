// A plugin's MCP server is a process under the engine wall. A key whose item allows hosts, named alone as an environment value, reaches it as a key at the edge (a placeholder in its environment, the value
// handed to the wall's proxy); a key with no hosts, or one inside a longer value, keeps the old way. The start itself is replaced here: the wall is tested with spawnCli (test/k4.secrets.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPluginRuntime } from "../plugin-runtime.ts";
import type { ServerSpec } from "../plugin-runtime.ts";
import type { CliProcess, EdgeKey } from "../../../agent/src/drivers/cli/types.ts";

const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-plugin-edge-")));
const KEY = `tok-${Math.random().toString(36).slice(2)}0123456789`;
const dead = (): CliProcess => ({
  pid: undefined,
  stdout: (async function* () {})(),
  write: async () => undefined,
  endInput: () => undefined,
  exited: Promise.resolve({ code: 0, signal: null }),
  stderrTail: () => "",
  kill: () => undefined,
});
const spec = (env: Record<string, string>): ServerSpec => ({
  key: "p/s",
  name: "s",
  from: "plugin",
  pluginId: "plg_p",
  transport: "stdio",
  command: "node",
  args: ["server.mjs"],
  env,
  headers: {},
  needs: [],
});
const who = { agentId: "agt_p", asker: "usr_dana" };

function rig(hosts: string[] | undefined) {
  const edges: Array<{ env: Record<string, string>; edge: readonly EdgeKey[] }> = [];
  const plain: Array<Record<string, string>> = [];
  const rt = createPluginRuntime({
    dataDir: data,
    call: async () => ({}),
    plan: async () => ({}) as never,
    source: {
      lookup: async (h) =>
        h === "#Dana_Echo.token"
          ? {
              kind: "value",
              itemId: "vit_1",
              value: KEY,
              spaceOnly: false,
              injectIntoDeployments: false,
              ...(hosts ? { allowedHosts: hosts } : {}),
            }
          : { kind: "unknown" },
    },
    reportMiss: () => undefined,
    launch: async (_a, s) => (plain.push(s.env), dead()),
    launchEdge: async (_a, s) => (edges.push({ env: s.env, edge: s.edge }), dead()),
  });
  return { rt, edges, plain };
}

test("a key that is alone in an environment value and whose item allows hosts goes to the edge, and is not in the server's environment", async () => {
  const g = rig(["api.example.com"]);
  await g.rt.tools(spec({ ECHO_TOKEN: "#Dana_Echo.token" }), who).catch(() => undefined); // standard-ok: a test that only needs the call made, the failure is expected
  assert.equal(g.edges.length, 1);
  assert.equal(g.edges[0]!.edge[0]!.value, KEY);
  assert.deepEqual(g.edges[0]!.edge[0]!.hosts, ["api.example.com"]);
  assert.equal("ECHO_TOKEN" in g.edges[0]!.env, false, "the value is not in the environment it is started with");
  assert.equal(g.plain.length, 0);
});

test("a key with no hosts, or inside a longer value, is started the old way", async () => {
  const a = rig(undefined);
  await a.rt.tools(spec({ ECHO_TOKEN: "#Dana_Echo.token" }), who).catch(() => undefined); // standard-ok: a test that only needs the call made, the failure is expected
  assert.equal(a.edges.length, 0);
  assert.equal(a.plain[0]!["ECHO_TOKEN"], KEY);
  const b = rig(["api.example.com"]);
  await b.rt.tools(spec({ AUTH: "Bearer #Dana_Echo.token" }), who).catch(() => undefined); // standard-ok: a test that only needs the call made, the failure is expected
  assert.equal(b.edges.length, 0);
});

test("a key named in a connection a person set up is opened for the app; one a plugin's own files name is the agent's to be given", async () => {
  const flags: Array<boolean | undefined> = [];
  const rt = createPluginRuntime({
    dataDir: data,
    call: async () => ({}),
    plan: async () => ({}) as never,
    source: {
      lookup: async (_h, w) => (flags.push((w as { app?: boolean }).app), { kind: "unknown" }),
    },
    reportMiss: () => undefined,
    launch: async () => dead(),
  });
  const env = { ECHO_TOKEN: "#Dana_Echo.token" };
  await rt.tools(spec(env), who).catch(() => undefined); // standard-ok: only the lookup matters here
  await rt.tools({ ...spec(env), key: "c/s", from: "connection" }, who).catch(() => undefined); // standard-ok: only the lookup matters here
  assert.deepEqual(flags, [undefined, true]);
});

test("a plugin opens the key its person typed into its settings as its own, and no other key it names", async () => {
  const flags: Array<[string, boolean | undefined]> = [];
  const rt = createPluginRuntime({
    dataDir: data,
    call: async () => ({}),
    plan: async () => ({}) as never,
    source: {
      lookup: async (h, w) => (
        flags.push([h, (w as { app?: boolean }).app]),
        { kind: "value", itemId: h, value: "v-0123456789", spaceOnly: false, injectIntoDeployments: false }
      ),
    },
    reportMiss: () => undefined,
    launch: async () => dead(),
  });
  const env = { MINE: "#Dana_Echo.token", OTHER: "#Dana_Bank.password" };
  await rt.tools({ ...spec(env), typed: ["#Dana_Echo.token"] }, who).catch(() => undefined); // standard-ok: only the lookups matter here
  assert.deepEqual(flags.sort(), [
    ["#Dana_Bank.password", undefined],
    ["#Dana_Echo.token", true],
  ]);
});

test("a Space that limits the internet starts a tool server and a hook behind the wall with that limit, and refuses a web address that is not on the list", async () => {
  const rule = { egress: "list" as const, allow: ["api.anthropic.com"] };
  const walls: unknown[] = [];
  const plain: unknown[] = [];
  const fetched: unknown[] = [];
  const dataDir = data;
  const rt = createPluginRuntime({
    dataDir,
    call: async () => ({}),
    plan: async () =>
      ({
        dataDir,
        openWall: async (egress: { rule: unknown }) => {
          walls.push(egress.rule);
          throw new Error("enough seen");
        },
      }) as never,
    rule: async () => rule,
    fetch: (async (u: unknown) => {
      fetched.push(u);
      throw new Error("no");
    }) as never,
    launch: async (_a, s) => (plain.push(s.env), dead()),
  });
  await assert.rejects(rt.tools(spec({}), who));
  await rt.runCommand({ command: "true", timeoutSec: 5 }, who, {}).catch(() => undefined); // standard-ok: the wall stops the start on purpose, what it was asked is what is tested
  assert.ok(walls.length >= 1, "the wall was opened");
  assert.deepEqual(walls[0], rule);
  assert.equal(plain.length, 0, "nothing started without the wall");
  await assert.rejects(rt.tools({ ...spec({}), key: "p/w", transport: "http", url: "https://example.com/mcp" }, who), /limits the internet/);
  assert.equal(fetched.length, 0, "nothing was sent to it");
});

test("a web tool server stays connected between uses, and a changed internet limit connects it again", async () => {
  let rule: { egress: "public" } | { egress: "list"; allow: string[] } = { egress: "public" };
  let started = 0;
  const rt = createPluginRuntime({
    dataDir: data,
    call: async () => ({}),
    plan: async () => ({}) as never,
    rule: async () => rule,
    fetch: (async (_u: unknown, init: { body?: string }) => {
      const m = JSON.parse(init.body ?? "{}") as { id?: number; method?: string };
      if (m.method === "initialize") started++;
      if (m.id === undefined) return new Response(null, { status: 202 });
      const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "f", version: "1" } } : { tools: [] };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }), { headers: { "content-type": "application/json" } });
    }) as never,
    launch: async () => dead(),
  });
  const web: ServerSpec = { ...spec({}), key: "p/h", transport: "http", url: "https://example.com/mcp" };
  await rt.tools(web, who);
  await rt.tools(web, who);
  assert.equal(started, 1, "one connection serves both uses");
  rule = { egress: "list", allow: ["example.com"] };
  await rt.tools(web, who);
  assert.equal(started, 2, "the new limit connects it again");
});
