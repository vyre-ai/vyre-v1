// When the Space limits what AI can reach on the internet (engine.egress is not "public"), an agent workspace has no network at all, and one that is running is made again at its next use.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDocker } from "../fixtures/fake-docker.ts";
import { createDockerApi } from "../../../sandbox/src/docker.ts";
import { createWorkspaceManager, workspaceName, WALLED_LINE, ensureRunning } from "../workspace.ts";

const AGENT = "agt_dex";

test("an agent workspace loses its network when the internet is limited, and gets it back", async () => {
  const dk = fakeDocker({ tmux: { scripts: {} } });
  let open = true;
  const clock = { t: 1_000_000 };
  const mgr = createWorkspaceManager({
    api: createDockerApi(dk.http),
    http: dk.http,
    now: () => clock.t,
    sleep: async (ms) => {
      clock.t += ms;
    },
    internetOpen: () => open,
  });
  const net = async (): Promise<string> => {
    const r = await dk.http({ method: "GET", path: `/containers/${workspaceName(AGENT)}/json` });
    const body = typeof r.body === "string" || r.body instanceof Uint8Array ? JSON.parse(Buffer.from(r.body as Uint8Array).toString()) : (r.body as never);
    return (body as { HostConfig: { NetworkMode: string } }).HostConfig.NetworkMode;
  };
  await mgr.ensure(AGENT);
  assert.notEqual(await net(), "none");
  open = false;
  // saving the setting looks at every running workspace: nobody has to run a command first
  assert.equal(await ensureRunning(mgr), 1);
  assert.equal(await net(), "none");
  assert.ok(WALLED_LINE.includes("internet"));
  open = true;
  clock.t += 60_000;
  await mgr.ensure(AGENT);
  assert.notEqual(await net(), "none");
});
