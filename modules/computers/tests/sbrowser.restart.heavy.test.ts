// @heavy docker
// The Space browser's container that has exited comes back by itself (owner, 30 Nov 2026: the Larkin server's vyre-sbrowser sat "Exited (0) 2 weeks ago" and no agent's browser ever opened again). On a real Docker
// host: a browser is opened, the container is stopped the way a host reboot or a crash leaves it, and the next tool call starts it again by itself, with the agent's profile and its volume kept; a container that was
// removed (but not its volume) is made again the same way. Runs only with VYRE_HEAVY_DOCKER=1 and VYRE_SPACE_BROWSER_IMAGE naming an image built from images/space-browser.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createDockerApi, unixSocketHttp } from "../../../sandbox/src/docker.ts";
import { createDockerSpaceBrowser } from "../sbrowser/docker.ts";
import { dockerThroughRunner, spaceId } from "../../../sandbox/src/runner-docker.ts";

const ON = process.env["VYRE_HEAVY_DOCKER"] === "1";
const skip: string | false = ON ? false : "needs VYRE_HEAVY_DOCKER=1 (the 20 s shard never starts the Space browser)";
const IMAGE = process.env["VYRE_SPACE_BROWSER_IMAGE"] ?? "vyre/space-browser:heavy";
// A real-shaped Space id, and every Docker call goes through the sites runner and its policy as on a Team server (rc.44's per-Space network name was refused by the runner and no test went through it).
const NAME = `vyre-sbrowser-${spaceId()}`;
const INGRESS = `vyre-ingress-rs${process.pid}`;
const direct = unixSocketHttp();
const runner = ON ? await dockerThroughRunner() : null;
const http = runner?.http ?? direct;
const api = createDockerApi(http);
const sb = createDockerSpaceBrowser({
  api,
  http,
  runner: { ingress: INGRESS },
  name: NAME,
  image: IMAGE,
  // no `user`: the product never sets one behind the runner, which refuses an exec that does
  startTimeoutMs: 90_000,
});
const open = (profileId: string) =>
  sb.tool({ profileId, tool: "chrome_open", args: { url: "about:blank" }, timeoutMs: 60_000 });
const running = async (): Promise<boolean> => api.containerRunning(NAME);

// the ingress stands in for vyred: a container labelled vyre.ingress that the runner joins to the browser's network (made on the socket, as the install makes the real one)
const ingress = async (): Promise<void> => {
  const made = await direct({
    method: "POST",
    path: "/containers/create",
    query: { name: INGRESS },
    json: { Image: IMAGE, Entrypoint: ["sleep", "3600"], Labels: { "vyre.ingress": "1" } },
  });
  assert.equal(made.status, 201, `the stand-in ingress is made (${made.status})`);
  await direct({ method: "POST", path: `/containers/${INGRESS}/start` });
};

after(async () => {
  if (!ON) return;
  await direct({ method: "POST", path: `/containers/${INGRESS}/stop`, query: { t: "1" } }).catch(() => undefined);
  await direct({ method: "DELETE", path: `/containers/${INGRESS}`, query: { force: "true" } }).catch(() => undefined);
  await api.containerStop(NAME, 5).catch(() => undefined);
  await api.containerRemove(NAME).catch(() => undefined);
  await http({ method: "DELETE", path: `/volumes/${NAME}-data`, query: { force: "true" } }).catch(() => undefined);
  await http({ method: "DELETE", path: `/networks/${NAME}net` }).catch(() => undefined);
  await runner?.close();
});

test(
  "@heavy an exited Space browser container is started again by the next open, and a removed one is made again with its volume",
  { skip, timeout: 420_000 },
  async () => {
    await ingress();
    await open("agt_restart");
    assert.deepEqual(runner?.refused, [], "the runner refused nothing the product asked for");
    assert.equal(await running(), true, "the first open starts the container");
    // frames: the page is drawn and a screenshot of it comes back (the same browser the live view streams)
    const shot = await sb.tool({ profileId: "agt_restart", tool: "chrome_screenshot", args: {}, timeoutMs: 30_000 });
    assert.ok(JSON.stringify(shot ?? "").length > 500, "a screenshot of the open page comes back");
    // the container exits (a host reboot, a crash, Docker restarted without the restart policy): nothing runs and the next open must not wait on it
    await api.containerStop(NAME, 5);
    assert.equal(await running(), false, "the container is exited");
    const back = await open("agt_restart");
    assert.ok(back, "the open after the exit answers");
    assert.equal(await running(), true, "the next open started the exited container by itself");
    // the same again after the container was removed (docker rm): it is made again, on its own volume
    await api.containerStop(NAME, 5);
    await api.containerRemove(NAME);
    assert.equal(await running(), false);
    await open("agt_restart");
    assert.equal(await running(), true, "a removed container is made again by the next open");
    // read on the socket: the runner reads only the old shared volume, never a Space's own (that is policy, not a defect)
    const vol = await direct({ method: "GET", path: `/volumes/${NAME}-data` });
    assert.equal(vol.status, 200, "the profiles' volume is the one it had");
  },
);
