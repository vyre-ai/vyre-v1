// The internet limit and a server that joined, on a booted Space that was just restarted: saving the limit cuts the shell running there (no command is run first), and a second server with no
// container runtime does not stop an agent being removed. The server Docker is the stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../../fixtures/seed/core/index.ts";
import { fakeDocker } from "../fixtures/fake-docker.ts";
import { boundWorkspaces } from "../impl.ts";
import { startWorkspaceDocker } from "../../../host/src/compute/docker-ask.ts";
import type { Daemon } from "../../../host/src/daemon/daemon.ts";
import { boot, enroll, OWNER_TOKEN, post } from "../../../host/tests/node-rig.ts";

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const ok = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<unknown> => {
  const r = await post(d, `/v1/${cap.replaceAll(".", "/")}`, { idempotencyKey: `wi-${cap}`, ...input }, OWNER_TOKEN);
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.json)}`);
  return r.json.data;
};
type Ask = { method: string; path: string; query?: Record<string, string>; jsonText?: string; bodyB64?: string };
const noEngine = { spawn: async () => Promise.reject(new Error("no engine here")) };

test("after a restart the internet limit still reaches a joined server, and one with no Docker blocks no removal", { timeout: 120_000 }, async (t) => {
  const dk = fakeDocker({ tmux: { scripts: {} } });
  const run = async (kind: string, input: Ask): Promise<unknown> => {
    if (kind !== "docker") throw new Error(`unexpected ${kind}`);
    const r = await dk.http({
      method: input.method,
      path: input.path,
      ...(input.query ? { query: input.query } : {}),
      ...(input.jsonText ? { json: JSON.parse(input.jsonText) } : {}),
      ...(input.bodyB64 ? { body: Buffer.from(input.bodyB64, "base64") } : {}),
    } as never);
    return { status: r.status, bodyB64: Buffer.from(r.body as Uint8Array).toString("base64") };
  };
  const first = await boot(bootCore, { workspaceRuntimeOff: true } as never);
  let d = first.d;
  const port = new URL(d.url).port;
  const nodeDir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-wsint-"));
  const bareDir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-wsint-bare-"));
  const joined: Array<{ abort: AbortController; running: Promise<unknown> }> = [];
  t.after(async () => {
    for (const j of joined) j.abort.abort();
    await Promise.allSettled(joined.map((j) => j.running));
    await d.stop();
    for (const x of [first.dir, nodeDir, bareDir]) fs.rmSync(x, { recursive: true, force: true });
  });
  const server = await enroll(d, nodeDir, [], noEngine, {
    facts: () => ({ os: "linux", arch: "x64", docker: true, version: "t" }),
    makeHost: () => ({ run }),
  });
  joined.push(server);
  const agent = ((await ok(d, "agents.create", { name: "Dex", role: "You help." })) as { agent: { agentId: string } }).agent.agentId;
  await ok(d, "terminal.open", { host: "agent_computer", agentId: agent, name: "server" });
  const net = (): string => String(dk.boxes.get(`vyre-ws-${agent}`)?.config.HostConfig.NetworkMode ?? "no container");
  assert.notEqual(net(), "none");

  const bare = await startWorkspaceDocker(bareDir, { dockerSocket: path.join(bareDir, "no-docker.sock") });
  const second = await enroll(d, bareDir, [], noEngine, {
      name: "bare-box",
      facts: () => ({ os: "linux", arch: "x64", docker: false, version: "t" }),
      makeHost: () => ({ run: (_k: string, i: unknown) => bare.ask(i as never) }),
    });
  joined.push(second);
  t.after(() => bare.close());
  await d.stop();
  d = (await boot(bootCore, { workspaceRuntimeOff: true, again: { dir: first.dir, port } } as never)).d;
  for (let i = 0; i < 200 && !d.nodeRelay.connected(server.nodeId); i++) await wait(100);
  assert.ok(d.nodeRelay.connected(server.nodeId), "the server is back");
  for (let i = 0; i < 200 && !d.nodeRelay.connected(second.nodeId); i++) await wait(100);
  assert.ok(d.nodeRelay.connected(second.nodeId), "the server with no Docker is back");

  await ok(d, "settings.set_space", { key: "engine.egress", value: { mode: "list", hosts: ["example.com"] } });
  for (let i = 0; i < 100 && !["none", "no container"].includes(net()); i++) await wait(100);
  assert.ok(["none", "no container"].includes(net()), `the shell is cut, not ${net()}`);

  await assert.doesNotReject(boundWorkspaces()!.remove(agent));
});
