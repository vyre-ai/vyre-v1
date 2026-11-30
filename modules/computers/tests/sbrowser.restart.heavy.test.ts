// @heavy docker
// The Space browser's container that has exited comes back by itself (owner, 30 Nov 2026: the MLA server's vyre-sbrowser sat "Exited (0) 2 weeks ago" and no agent's browser ever opened again). On a real Docker
// host: a browser is opened, the container is stopped the way a host reboot or a crash leaves it, and the next tool call starts it again by itself, with the agent's profile and its volume kept; a container that was
// removed (but not its volume) is made again the same way. Runs only with VYRE_HEAVY_DOCKER=1 and VYRE_SPACE_BROWSER_IMAGE naming an image built from images/space-browser.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createDockerApi, unixSocketHttp } from "../../../sandbox/src/docker.ts";
import { createDockerSpaceBrowser } from "../sbrowser/docker.ts";

const ON = process.env["VYRE_HEAVY_DOCKER"] === "1";
const skip: string | false = ON ? false : "needs VYRE_HEAVY_DOCKER=1 (the 20 s shard never starts the Space browser)";
const IMAGE = process.env["VYRE_SPACE_BROWSER_IMAGE"] ?? "vyre/space-browser:heavy";
const NAME = `vyre-sbrowser-rs${process.pid}${Math.random().toString(36).slice(2, 6)}`;
const http = unixSocketHttp();
const api = createDockerApi(http);
const sb = createDockerSpaceBrowser({
  api,
  http,
  name: NAME,
  image: IMAGE,
  user: { uid: 10001, gid: 10001 },
  startTimeoutMs: 90_000,
});
const open = (profileId: string) =>
  sb.tool({ profileId, tool: "chrome_open", args: { url: "about:blank" }, timeoutMs: 60_000 });
const running = async (): Promise<boolean> => api.containerRunning(NAME);

after(async () => {
  if (!ON) return;
  await api.containerStop(NAME, 5).catch(() => undefined);
  await api.containerRemove(NAME).catch(() => undefined);
  await http({ method: "DELETE", path: `/volumes/${NAME}-data`, query: { force: "true" } }).catch(() => undefined);
  await http({ method: "DELETE", path: `/networks/${NAME}net` }).catch(() => undefined);
});

test(
  "@heavy an exited Space browser container is started again by the next open, and a removed one is made again with its volume",
  { skip, timeout: 420_000 },
  async () => {
    await open("agt_restart");
    assert.equal(await running(), true, "the first open starts the container");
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
    const vol = await http({ method: "GET", path: `/volumes/${NAME}-data` });
    assert.equal(vol.status, 200, "the profiles' volume is the one it had");
  },
);
