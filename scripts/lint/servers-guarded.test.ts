// Every place that listens for callers, and what keeps one bad caller from ending the process.
// A new one fails here until it is added with its protection.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const LISTENS = /\bcreateServer\(|\.on\(["']upgrade["']/;
const CODE = ["host/src", "modules", "apps", "relay", "sandbox/src", "images", "kernel", "ui/server", "lib", "packages"];

/** how many places the file listens in, and the test that sends it bad input, or why it needs none */
const COVERED: Record<string, [number, string]> = {
  "apps/reports/src/main.ts": [1, "apps/reports/tests/server.test.ts"],
  "host/src/caddy/accesslog.ts": [1, "why: reads our own web server's log lines inside a try"],
  "host/src/daemon/damaged-db.ts": [1, "why: answers every request with the same words and reads nothing of it"],
  "host/src/peers/relay-space.ts": [2, "why: both listeners are wrapped in guardRequest and guardUpgrade"],
  "host/src/seams/turn-child.ts": [1, "why: the listener is the TURN library's, in a process of its own"],
  "host/src/seams/turn.ts": [1, "why: opens a port only to learn a free number"],
  "host/src/sites-runner/server.ts": [1, "why: the whole handler catches and answers"],
  "host/src/ws.ts": [1, "why: answers plain requests with the same words; upgrades are wrapped by its callers"],
  "images/agent-computer/agentd/stream.ts": [2, "test/agent-servers.bad-input.test.ts"],
  "images/space-browser/browserd/bridge.ts": [1, "test/agent-servers.bad-input.test.ts"],
  "images/space-browser/browserd/start.ts": [1, "test/agent-servers.bad-input.test.ts"],
  "images/space-browser/browserd/view.ts": [2, "test/agent-servers.bad-input.test.ts"],
  "lib/internet-door.ts": [1, "lib/internet-door.test.ts"],
  "modules/engine/mcp-bridge.ts": [1, "modules/engine/tests/mcp-bridge.test.ts"],
  "relay/node/server.js": [4, "relay/node/tests/bad-request.test.js"],
  "sandbox/src/egress.ts": [2, "sandbox/tests/sandbox.bad-input.test.ts"],
  "sandbox/src/key-helper/server.ts": [1, "why: a line that is not a JSON object closes that connection (onLines in protocol.ts)"],
  "sandbox/src/net/guest.ts": [1, "why: passes bytes through without reading them; errors close both sides"],
  "sandbox/src/net/host.ts": [1, "why: passes bytes through without reading them; errors close both sides"],
  "sandbox/src/tcp-door.ts": [1, "why: passes bytes through without reading them; errors close both sides"],
  "sandbox/src/wsl/agent.ts": [1, "sandbox/tests/sandbox.bad-input.test.ts"],
};

const sources = (): string[] =>
  execFileSync("git", ["ls-files", "--", ...CODE], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 })
    .split("\n")
    .filter((f) => /\.(ts|js|mjs)$/.test(f) && !/(^|\/)(tests?|testkit|fixtures)\/|\.test\.|\.d\.ts$/.test(f));

const places = (f: string): string[] =>
  readFileSync(ROOT + f, "utf8")
    .split("\n")
    .filter((l) => LISTENS.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l));

test("every place that listens for callers is listed with its protection", () => {
  const found: Record<string, number> = {};
  for (const f of sources()) {
    const n = existsSync(ROOT + f) ? places(f).length : 0;
    if (n > 0) found[f] = n;
  }
  const listed = Object.fromEntries(Object.entries(COVERED).map(([f, [n]]) => [f, n]));
  assert.deepEqual(found, listed, "a listener came or went: wrap it (host/src/daemon/safe-request.ts) or send it bad input in a test, then list it above");
});

test("the protection each one names is really there", () => {
  for (const [f, [, by]] of Object.entries(COVERED)) if (!by.startsWith("why: ")) assert.ok(existsSync(ROOT + by), `${f}: ${by} is gone`);
  for (const line of places("host/src/peers/relay-space.ts")) assert.match(line, /guard(Request|Upgrade)\(/);
});
