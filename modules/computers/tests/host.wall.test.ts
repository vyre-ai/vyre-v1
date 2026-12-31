// When the Space limits what AI can reach on the internet, no agent computer is created, started or used, on this server or on a joined machine.
import test from "node:test";
import assert from "node:assert/strict";
import type { DockerApi, DockerHttp } from "../../../sandbox/src/docker.ts";
import { createDockerComputerHost } from "../impl.ts";
import { createRemoteHost } from "../remote.ts";
import { bindSpaceInternet, NO_BROWSER_LINE } from "../walled.ts";

const refused = { message: NO_BROWSER_LINE, code: "unavailable" };
const id = { computerId: "cmt_01a1b2c3-d4e5-4f60-8a7b-0123456789ab", agentId: "agt_dex" };
const call = { ...id, tool: "chrome_open", args: {}, timeoutMs: 1000 };

test("this server: create, start and use are refused and nothing reaches Docker", async () => {
  const touched: string[] = [];
  const trap = new Proxy({}, { get: (_t, k) => async () => void touched.push(String(k)) });
  const host = createDockerComputerHost({
    api: trap as unknown as DockerApi,
    http: (async (r) => {
      touched.push(r.path);
      return { status: 200, body: new Uint8Array() };
    }) as DockerHttp,
    internetOpen: () => false,
  });
  await assert.rejects(host.create(id as never), refused);
  await assert.rejects(host.start(id as never), refused);
  await assert.rejects(host.tool(call as never), refused);
  assert.deepEqual(touched, []);
});

test("a joined machine: create, start and use are refused before the machine is asked", async (t) => {
  t.after(() => bindSpaceInternet(undefined));
  bindSpaceInternet(() => false);
  const db = new Proxy({}, { get: () => () => assert.fail("a job was about to be made") });
  const host = createRemoteHost({ db: db as never, now: () => 0, nodeId: "nod_mac" });
  await assert.rejects(host.create(id as never), refused);
  await assert.rejects(host.start(id as never), refused);
  await assert.rejects(host.tool(call as never), refused);
});
