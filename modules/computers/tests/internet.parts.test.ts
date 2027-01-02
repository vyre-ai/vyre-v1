// 731: the real parts the half-minute check leans on, each against a pretend Docker, so unplugging one fails here.
import test from "node:test";
import assert from "node:assert/strict";
import type { DockerApi, DockerHttp } from "../../../sandbox/src/docker.ts";
import { createDockerComputerHost } from "../impl.ts";
import { createDockerSpaceBrowser } from "../sbrowser/docker.ts";

const DOOR = "http://vyre-host:3181";

/** A Docker with one container and networks that have a road out until told otherwise. */
function pretend() {
  const s = { running: true, internal: false, door: DOOR as string | null, calls: [] as string[], onStart: () => {} };
  const api = {
    containerRunning: async () => s.running,
    containerStart: async () => { s.running = true; s.onStart(); },
    containerStop: async () => { s.calls.push("stop"); s.running = false; },
    containerRemove: async () => { s.calls.push("remove"); },
    exec: async () => ({ exitCode: 0, stdout: "{}", stderr: "" }),
  } as unknown as DockerApi;
  const http: DockerHttp = async (r) => {
    const status = r.method === "DELETE" ? 204 : 200;
    return { status, headers: {}, body: new TextEncoder().encode(JSON.stringify({ Internal: s.internal })) };
  };
  return { s, api, http };
}

const host = (p: ReturnType<typeof pretend>) =>
  createDockerComputerHost({ api: p.api, http: p.http, runner: {}, door: () => p.s.door, sleep: async () => {} } as never);

test("this server can see a computer running around the address, and stop it", async () => {
  const p = pretend();
  const h = host(p);
  assert.equal(await h.outside!("cmt_abc"), true);
  await h.cut!("cmt_abc");
  assert.deepEqual(p.s.calls, ["stop"]);
  assert.equal(await h.outside!("cmt_abc"), false);
});

test("a computer whose address was saved while it woke is stopped at the end of the wake", async () => {
  const p = pretend();
  p.s.running = false;
  p.s.door = null;
  p.s.onStart = () => { p.s.door = DOOR; };
  await assert.rejects(host(p).start({ computerId: "cmt_abc", tabLimit: 1 }), /internet address changed/);
  assert.equal(p.s.running, false);
});

test("the agent browser looks again after a change, and drops a container made under the other setting", async () => {
  const p = pretend();
  p.s.internal = true;
  const sb = createDockerSpaceBrowser({ api: p.api, http: p.http, runner: {}, door: () => p.s.door } as never);
  await sb.fitDoor!();
  assert.deepEqual(p.s.calls, []);
  p.s.internal = false;
  await sb.fitDoor!();
  assert.deepEqual(p.s.calls, ["stop", "remove"]);
});

