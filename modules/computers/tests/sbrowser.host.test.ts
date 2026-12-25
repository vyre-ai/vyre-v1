// The Docker adapter of the Space browser against a scripted Engine: one container for the Space host made on the first tool, started once, driven by one `docker exec <container> /opt/browserd/ctl ...` per call.
// Its config is held to the same profile as an agent computer (no capability, no Docker socket, only its own volume).
import test from "node:test";
import assert from "node:assert/strict";
import type { ContainerConfig, DockerApi } from "../../../sandbox/src/docker.ts";
import { reviewComputerConfig } from "../impl.ts";
import {
  BROWSERD_CTL,
  browserContainerConfig,
  createDockerSpaceBrowser,
  migrationContainerConfig,
  migrationName,
} from "../sbrowser/docker.ts";
import { ToolError } from "../handlers/tools/common.ts";

type Exec = { exitCode: number | null; stdout: string; stderr: string };
function engine(onCtl: (action: string, body: Record<string, unknown>) => Exec, o: { image?: boolean } = {}) {
  const created: Array<{ name: string; config: ContainerConfig }> = [];
  const execs: Array<{ name: string; cmd: readonly string[]; user?: string }> = [];
  const running = new Set<string>();
  let starts = 0;
  const api: DockerApi = {
    async ping() {
      return true;
    },
    async imageExists() {
      return o.image !== false;
    },
    async networkCreate() {
      throw new Error("no networks");
    },
    async networkRemove() {
      throw new Error("no networks");
    },
    async containerCreate(name, config) {
      created.push({ name, config });
      return `id-${name}`;
    },
    async containerStart(id) {
      starts += 1;
      running.add(id.replace(/^id-/, ""));
    },
    async containerStop(id) {
      running.delete(id);
    },
    async containerRemove(id) {
      running.delete(id);
    },
    async containerRunning(id) {
      return running.has(id.replace(/^id-/, ""));
    },
    async exec(name, a) {
      execs.push({ name, cmd: a.cmd, ...(a.user ? { user: a.user } : {}) });
      return onCtl(String(a.cmd[1]), JSON.parse(String(a.cmd[2])));
    },
    async putArchive() {},
  };
  return {
    api,
    created,
    execs,
    get starts() {
      return starts;
    },
  };
}
const ok = (v: unknown): Exec => ({ exitCode: 0, stdout: `${JSON.stringify(v)}\n`, stderr: "" });

test("the first tool makes and starts the one container, waits for browserd, then asks it; the second tool reuses it", async () => {
  const e = engine((action) =>
    action === "status" ? ok({ profiles: [] }) : ok({ url: "https://example.com/", title: "T", loading: false }),
  );
  const sb = createDockerSpaceBrowser({ api: e.api, user: { uid: 10001, gid: 10001 }, sleep: async () => {} });
  const out = await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: { tabId: "t1" }, timeoutMs: 1000 });
  assert.deepEqual(out, { url: "https://example.com/", title: "T", loading: false });
  assert.equal(e.created.length, 1);
  assert.equal(e.created[0]!.name, "vyre-sbrowser");
  assert.equal(e.starts, 1);
  const tool = e.execs.find((x) => x.cmd[1] === "tool")!;
  assert.equal(tool.cmd[0], BROWSERD_CTL);
  assert.equal(tool.user, "10001:10001");
  assert.deepEqual(JSON.parse(String(tool.cmd[2])), {
    profileId: "agt_dex",
    tool: "chrome_state",
    args: { tabId: "t1" },
    timeoutMs: 1000,
  });
  await sb.tool({ profileId: "agt_scout", tool: "chrome_state", args: {}, timeoutMs: 1000 });
  assert.equal(e.created.length, 1, "one service for the Space host, not one per agent");
  assert.equal(e.starts, 1);
});

test("a local Space browser image name (vyre/...) is never asked of a registry: Docker would look on Docker Hub, which is not Vyre's", async () => {
  for (const image of [undefined, "vyre/space-browser:1", "docker.io/vyre/space-browser:1"]) {
    const e = engine(() => ok({}), { image: false });
    const asked: string[] = [];
    const http = async (r: { method: string; path: string }) => {
      asked.push(r.path);
      return { status: 200, body: new Uint8Array() };
    };
    const sb = createDockerSpaceBrowser({
      api: e.api,
      http,
      ...(image ? { image } : {}),
      sleep: async () => {},
    } as never);
    await assert.rejects(
      () => sb.tool({ profileId: "agt_dex", tool: "chrome_status", args: {}, timeoutMs: 1000 }),
      (err: Error) => /not on this server/.test(err.message) && /never fetched/.test(err.message),
      String(image),
    );
    assert.equal(asked.includes("/images/create"), false, `no fetch was tried for ${String(image)}`);
    assert.equal(e.created.length, 0);
  }
});

test("available is whether the container runtime answers; behind the runner the service has its own network, with the ingress joined, and a missing image is fetched", async () => {
  const e = engine(() => ok({}), { image: false });
  const pulled: string[] = [];
  const reqs: Array<{ method: string; path: string; json?: unknown }> = [];
  const http = async (r: { method: string; path: string; query?: Record<string, string>; json?: unknown }) => {
    reqs.push({ method: r.method, path: r.path, ...(r.json !== undefined ? { json: r.json } : {}) });
    if (r.path === "/images/create") {
      pulled.push(JSON.stringify(r.query));
      (e as unknown as { gotImage: boolean }).gotImage = true;
    }
    return { status: r.path.startsWith("/networks/create") ? 201 : 200, body: new Uint8Array() };
  };
  const api = {
    ...e.api,
    async imageExists() {
      return (e as unknown as { gotImage?: boolean }).gotImage === true;
    },
  };
  const sb = createDockerSpaceBrowser({
    api,
    http,
    runner: { ingress: "vyre-vyred", alias: "vyre-host" },
    image: "ghcr.io/vyre-ai/space-browser:1.2",
    sleep: async () => {},
  });
  assert.equal(await sb.available(), true);
  await sb.tool({ profileId: "agt_dex", tool: "chrome_status", args: {}, timeoutMs: 1000 });
  assert.deepEqual(pulled, [JSON.stringify({ fromImage: "ghcr.io/vyre-ai/space-browser", tag: "1.2" })]);
  const net = reqs.find((r) => r.path === "/networks/create")!;
  assert.deepEqual(net.json, {
    Name: "vyre-sbrowsernet",
    Driver: "bridge",
    CheckDuplicate: true,
    Labels: { "vyre.sbrowser": "1" },
  });
  const join = reqs.find((r) => r.path === "/networks/vyre-sbrowsernet/connect")!;
  assert.deepEqual(join.json, { Container: "vyre-vyred", EndpointConfig: { Aliases: ["vyre-host"] } });
  assert.equal(e.created[0]!.config.HostConfig.NetworkMode, "vyre-sbrowsernet");
  assert.deepEqual(reviewComputerConfig(e.created[0]!.config), []);
  const down = createDockerSpaceBrowser({
    api: {
      ...e.api,
      async ping() {
        return false;
      },
    },
  });
  assert.equal(await down.available(), false);
});

test("calls that arrive together start the container once", async () => {
  const e = engine(() => ok({}));
  const sb = createDockerSpaceBrowser({ api: e.api, sleep: async () => {} });
  await Promise.all(
    ["agt_a1", "agt_b2", "agt_c3"].map((profileId) =>
      sb.tool({ profileId, tool: "chrome_status", args: {}, timeoutMs: 1000 }),
    ),
  );
  assert.equal(e.created.length, 1);
  assert.equal(e.starts, 1);
});

test("the Vault channel and a person at the controls go with the call, to browserd, for that profile", async () => {
  const e = engine(() => ok({ ok: true }));
  const sb = createDockerSpaceBrowser({ api: e.api, sleep: async () => {} });
  await sb.tool({
    profileId: "agt_dex",
    tool: "chrome_fill",
    args: { fields: [] },
    timeoutMs: 1000,
    fill: { url: "http://vyre-host/fill", token: "t".repeat(24) },
    by: "person",
  });
  const body = JSON.parse(String(e.execs.find((x) => x.cmd[1] === "tool")!.cmd[2]));
  assert.deepEqual(
    [body.profileId, body.fillUrl, body.fillToken, body.by],
    ["agt_dex", "http://vyre-host/fill", "t".repeat(24), "person"],
  );
  await sb.takeover({ profileId: "agt_dex", personId: "usr_dana" });
  await sb.giveBack("agt_dex");
  const seen = e.execs.map((x) => `${x.cmd[1]} ${JSON.parse(String(x.cmd[2])).profileId ?? ""}`);
  assert.ok(seen.includes("takeover agt_dex") && seen.includes("give_back agt_dex"));
});

test("a refusal printed by browserd keeps its code; anything else is an unavailable browser; a missing image says what to do", async () => {
  for (const code of ["timeout", "paused", "not_found", "bad_input", "held", "unavailable"] as const) {
    const e = engine((action) =>
      action === "status"
        ? ok({})
        : { exitCode: 1, stdout: "", stderr: `noise\n${JSON.stringify({ code, message: `said ${code}` })}\n` },
    );
    const sb = createDockerSpaceBrowser({ api: e.api, sleep: async () => {} });
    await assert.rejects(
      () => sb.tool({ profileId: "agt_dex", tool: "chrome_click", args: {}, timeoutMs: 1000 }),
      (x) => x instanceof ToolError && x.code === code && x.message === `said ${code}`,
    );
  }
  const odd = createDockerSpaceBrowser({
    api: engine((a) => (a === "status" ? ok({}) : { exitCode: 139, stdout: "", stderr: "Segmentation fault" })).api,
    sleep: async () => {},
  });
  await assert.rejects(
    () => odd.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 }),
    (x) => x instanceof ToolError && x.code === "unavailable" && /139/.test(x.message),
  );
  const noImage = createDockerSpaceBrowser({ api: engine(() => ok({}), { image: false }).api, sleep: async () => {} });
  await assert.rejects(
    () => noImage.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 }),
    (x) => x instanceof ToolError && x.code === "unavailable" && /image/.test(x.message),
  );
});

test("a browserd that never answers is an unavailable browser after the start time, not a hang", async () => {
  const e = engine(() => ({ exitCode: 3, stdout: "", stderr: "browserd is not answering" }));
  const sb = createDockerSpaceBrowser({
    api: e.api,
    startTimeoutMs: 50,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 10))),
  });
  await assert.rejects(
    () => sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 }),
    (x) => x instanceof ToolError && x.code === "unavailable" && /did not answer in time/.test(x.message),
  );
});

test("the container is held to the computer profile: no capability, no new privileges, no Docker socket, only its own volume, limits set", () => {
  const c = browserContainerConfig({ api: {} as DockerApi });
  assert.deepEqual(reviewComputerConfig(c), []);
  assert.deepEqual(c.HostConfig.Binds, ["vyre-sbrowser-data:/data:rw"]);
  assert.equal(c.HostConfig.CapDrop[0], "ALL");
  assert.ok(c.HostConfig.Tmpfs["/tmp"]!.includes("noexec"));
  assert.ok(c.HostConfig.Memory > 0 && c.HostConfig.PidsLimit > 0);
  assert.ok(!c.Env.some((x) => /TOKEN|SECRET|KEY/i.test(x)), "no secret in the environment");
  const small = browserContainerConfig({
    api: {} as DockerApi,
    limits: { memoryMb: 1024, cpus: 1 },
    maxRunning: 2,
    idleMinutes: 3,
    name: "vyre-sbrowser-x",
  });
  assert.equal(small.HostConfig.Memory, 1024 * 1024 * 1024);
  // the service stays up while its daemon runs: it ends itself only after half a day with nobody asking
  assert.deepEqual(small.Env, [
    "VYRE_BROWSER_MAX_RUNNING=2",
    "VYRE_BROWSER_IDLE_MINUTES=3",
    "VYRE_BROWSER_ORPHAN_MINUTES=720",
  ]);
  assert.deepEqual(small.HostConfig.Binds, ["vyre-sbrowser-x-data:/data:rw"]);
});

test("stop does nothing when the container is not running, forget starts it to remove a deleted agent's folder (its sign-ins must not stay), and profiles lists what browserd says", async () => {
  const e = engine((a) =>
    a === "status"
      ? ok({
          profiles: [
            {
              profileId: "agt_dex",
              running: true,
              tabs: 1,
              busy: false,
              takeover: false,
              viewers: 0,
              lastActiveAt: 1,
              held: 0,
              paused: false,
            },
          ],
          maxRunning: 4,
        })
      : ok({}),
  );
  const sb = createDockerSpaceBrowser({ api: e.api, sleep: async () => {} });
  await sb.stop("agt_dex");
  assert.equal(e.execs.length, 0);
  const est = await sb.profiles();
  assert.deepEqual(est.profiles, []);
  assert.ok(est.maxRunning >= 1, "a service that is not running says how many it would hold, from memory");
  await sb.forget("agt_gone");
  assert.equal(e.starts, 1, "the service started for the removal");
  assert.ok(
    e.execs.some((x) => x.cmd[1] === "forget" && JSON.parse(String(x.cmd[2])).profileId === "agt_gone"),
    "and the folder was removed",
  );
  await sb.tool({ profileId: "agt_dex", tool: "chrome_status", args: {}, timeoutMs: 1000 });
  const p = await sb.profiles();
  assert.equal(p.profiles[0]!.profileId, "agt_dex");
  assert.equal(p.maxRunning, 4);
  await sb.forget("agt_dex");
  assert.ok(e.execs.some((x) => x.cmd[1] === "forget"));
});

test("downloads: listed without starting the container, read and dropped by one exec each", async () => {
  const e = engine((action, body) => {
    if (action === "downloads") return ok({ downloads: [{ name: "a.pdf", size: 3, at: 5 }] });
    if (action === "download_read")
      return ok({ base64: Buffer.from(`file ${String(body["name"])}`).toString("base64") });
    return ok({});
  });
  const sb = createDockerSpaceBrowser({ api: e.api, sleep: async () => {} });
  assert.deepEqual(await sb.downloads("agt_dex"), []);
  assert.equal(e.execs.length, 0, "a container that is not running has no downloads and is not started");
  await sb.tool({ profileId: "agt_dex", tool: "chrome_status", args: {}, timeoutMs: 1000 });
  assert.deepEqual(await sb.downloads("agt_dex"), [{ name: "a.pdf", size: 3, at: 5 }]);
  assert.equal(Buffer.from(await sb.downloadRead("agt_dex", "a.pdf")).toString(), "file a.pdf");
  await sb.downloadAck("agt_dex", "a.pdf");
  const seen = e.execs.map((x) => `${x.cmd[1]} ${JSON.parse(String(x.cmd[2])).name ?? ""}`.trim());
  assert.deepEqual(seen.slice(-3), ["downloads", "download_read a.pdf", "download_ack a.pdf"]);
});

test("Chrome's data of an old computer replaces the profile's: the folder is emptied inside the service, the tar goes into the profile's own folder, and nothing else is touched", async () => {
  const e = engine(() => ok({}));
  const puts: Array<{ id: string; dir: string; bytes: number }> = [];
  const api = {
    ...e.api,
    async putArchive(id: string, dir: string, tar: Uint8Array) {
      puts.push({ id, dir, bytes: tar.length });
    },
  };
  const sb = createDockerSpaceBrowser({ api, sleep: async () => {} });
  const r = await sb.importChrome("agt_dex", new Uint8Array([1, 2, 3]));
  assert.deepEqual(r, { bytes: 3 });
  assert.deepEqual(puts, [{ id: "vyre-sbrowser", dir: "/data/profiles/agt_dex", bytes: 3 }]);
  assert.ok(e.execs.some((x) => x.cmd[1] === "reset_chrome" && JSON.parse(String(x.cmd[2])).profileId === "agt_dex"));
});

test("the container's limits grow with how many browsers it holds, within what the runner allows", () => {
  // an admin's bound of six: the old sizing
  const six = browserContainerConfig({ api: {} as DockerApi, maxRunning: 6 });
  assert.equal(six.HostConfig.Memory, (512 + 6 * 512) * 1024 * 1024);
  assert.equal(six.HostConfig.NanoCpus, 3e9);
  // no bound (owner, 12 Nov): the host's memory budget, never above the runner's 8 GB, and half its cores up to 4; no fixed count is passed to browserd
  const small = browserContainerConfig({ api: {} as DockerApi, host: { memoryMb: 4096, cpus: 2 } });
  assert.equal(small.HostConfig.Memory, (4096 - 1536) * 1024 * 1024);
  assert.equal(small.HostConfig.NanoCpus, 1e9);
  assert.ok(!small.Env.some((x) => x.startsWith("VYRE_BROWSER_MAX_RUNNING=")));
  assert.equal(small.HostConfig.PidsLimit, 2048, "a small host: the usual cap");
  assert.equal(
    browserContainerConfig({ api: {} as DockerApi, host: { memoryMb: 16384, cpus: 8 } }).HostConfig.PidsLimit,
    100 + 120 * Math.floor((16384 - 1536 - 512) / 256),
    "the process cap follows the browsers memory holds (about 120 tasks each)",
  );
  assert.equal(
    browserContainerConfig({ api: {} as DockerApi, host: { memoryMb: 32768, cpus: 16 }, runner: {} }).HostConfig
      .PidsLimit,
    100 + 120 * Math.floor((32768 - 1536 - 512) / 256),
    "behind the runner: the task cap its policy allows for that host",
  );
  const big = browserContainerConfig({ api: {} as DockerApi, host: { memoryMb: 32768, cpus: 16 }, runner: {} });
  assert.equal(
    big.HostConfig.Memory,
    (32768 - 1536) * 1024 * 1024,
    "behind the runner the same: its policy allows the host's budget (computers-policy.ts sbrowserBounds)",
  );
  assert.equal(
    browserContainerConfig({ api: {} as DockerApi, host: { memoryMb: 32768, cpus: 16 } }).HostConfig.Memory,
    (32768 - 1536) * 1024 * 1024,
    "without it: the host's whole budget",
  );
  assert.equal(big.HostConfig.NanoCpus, 4e9);
  assert.deepEqual(reviewComputerConfig(big), []);
  const huge = browserContainerConfig({ api: {} as DockerApi, maxRunning: 40 });
  assert.equal(huge.HostConfig.Memory, 8192 * 1024 * 1024, "never above the runner's cap");
  assert.equal(huge.HostConfig.NanoCpus, 4e9);
  assert.deepEqual(reviewComputerConfig(huge), []);
});

test("with Engine access and no runner the service gets a network of its own, names the host on it for the Vault channel, and the daemon learns its subnet", async () => {
  const e = engine(() => ok({}));
  const reqs: Array<{ method: string; path: string; json?: unknown }> = [];
  const http = async (r: { method: string; path: string; json?: unknown }) => {
    reqs.push({ method: r.method, path: r.path, ...(r.json !== undefined ? { json: r.json } : {}) });
    if (r.method === "GET" && r.path === "/networks/vyre-sbrowsernet")
      return {
        status: 200,
        body: new TextEncoder().encode(
          JSON.stringify({ IPAM: { Config: [{ Subnet: "172.29.0.0/16", Gateway: "172.29.0.1" }] } }),
        ),
      };
    return { status: r.path === "/networks/create" ? 201 : 200, body: new Uint8Array() };
  };
  const sb = createDockerSpaceBrowser({ api: e.api, http, sleep: async () => {} });
  await sb.tool({ profileId: "agt_dex", tool: "chrome_status", args: {}, timeoutMs: 1000 });
  const c = e.created[0]!.config;
  assert.equal(
    c.HostConfig.NetworkMode,
    "vyre-sbrowsernet",
    "not the default bridge, beside every other container and the host",
  );
  assert.deepEqual(
    c.HostConfig.ExtraHosts,
    ["host.docker.internal:172.29.0.1"],
    "the daemon is reached at the network's own gateway, where it knows the caller",
  );
  assert.ok(!reqs.some((r) => r.path.endsWith("/connect")), "no ingress joins without the runner");
  assert.deepEqual(sb.subnets?.(), ["172.29.0.0/16"]);
  const { bindSpaceBrowser } = await import("../sbrowser/port.ts");
  const { computerSubnets } = await import("../impl.ts");
  bindSpaceBrowser(sb);
  try {
    assert.ok(
      computerSubnets().includes("172.29.0.0/16"),
      "a request from the Space browser reaches only the Vault channel of the daemon",
    );
  } finally {
    bindSpaceBrowser(null);
  }
  assert.deepEqual(reviewComputerConfig(c), []);
});

// Review finding 4 (12 Nov): a call was repeated whenever the error said "not answering", which ctl also printed after the request was sent. Only a request that never reached browserd is asked again.
test("a call is asked again only when ctl says browserd was not up (nothing was sent); one lost after it was sent is an error, never repeated", async () => {
  for (const [stderr, again] of [
    [{ code: "unavailable", message: "browserd is not up yet: connect ENOENT /tmp/browserd.sock" }, true],
    [{ code: "unavailable", message: "browserd stopped while it worked on the request: read ECONNRESET" }, false],
    [{ code: "unavailable", message: "browserd is not answering: write EPIPE" }, false],
  ] as const) {
    let tools = 0;
    const e = engine((action) => {
      if (action === "status") return ok({});
      tools += 1;
      return tools === 1 ? { exitCode: 3, stdout: "", stderr: `${JSON.stringify(stderr)}\n` } : ok({ ok: true });
    });
    const sb = createDockerSpaceBrowser({ api: e.api, sleep: async () => {} });
    const r = await sb.tool({ profileId: "agt_dex", tool: "chrome_click", args: { ref: "e1" }, timeoutMs: 1000 }).then(
      () => "done",
      (x: unknown) => (x as Error).message,
    );
    assert.equal(tools, again ? 2 : 1, `${stderr.message}: sent ${tools} times`);
    assert.equal(r === "done", again, stderr.message);
  }
});

test("ctl says whether the request was sent: no socket is 'not up yet' (exit 3), a browserd that drops the request is 'stopped while it worked' (exit 4)", async () => {
  const { spawnSync, spawn } = await import("node:child_process");
  const { createServer } = await import("node:net");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const ctl = path.join(path.dirname(new URL(import.meta.url).pathname), "../../../images/space-browser/browserd/ctl");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctl-"));
  try {
    const none = spawnSync(process.execPath, [ctl, "tool", "{}"], {
      env: { ...process.env, VYRE_BROWSERD_SOCKET: path.join(dir, "absent.sock") },
      encoding: "utf8",
    });
    assert.equal(none.status, 3);
    assert.match(none.stderr, /browserd is not up yet/);
    const sockPath = path.join(dir, "b.sock");
    const server = createServer((c) => {
      c.once("data", () => c.destroy());
    });
    await new Promise<void>((r) => server.listen(sockPath, () => r()));
    const out = await new Promise<{ status: number | null; stderr: string }>((resolve) => {
      const p = spawn(process.execPath, [ctl, "tool", "{}"], {
        env: { ...process.env, VYRE_BROWSERD_SOCKET: sockPath },
      });
      let err = "";
      p.stderr.on("data", (d: Buffer) => {
        err += d.toString();
      });
      p.on("exit", (status) => resolve({ status, stderr: err }));
    });
    server.close();
    assert.equal(out.status, 4, out.stderr);
    assert.match(out.stderr, /browserd stopped while it worked on the request/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a container of an earlier release that is busy or held is kept until it is quiet, with a line saying so, then replaced", async () => {
  let busy = true;
  const e = engine((action) =>
    action === "status"
      ? ok({
          profiles: [
            {
              profileId: "agt_dex",
              running: true,
              tabs: 1,
              busy,
              takeover: false,
              viewers: 0,
              lastActiveAt: 1,
              held: 0,
              paused: false,
            },
          ],
        })
      : ok({ ok: true }),
  );
  await e.api.containerStart("vyre-sbrowser"); // it runs already, made by an earlier release
  let removed = 0;
  const api = {
    ...e.api,
    async containerRemove(id: string) {
      removed += 1;
      await e.api.containerRemove(id);
    },
  };
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const http = async (r: { method: string; path: string }) => {
    // once this release has made its container, the Engine reports that one (made from the new image, after this daemon started)
    if (r.method === "GET" && r.path === "/containers/vyre-sbrowser/json")
      return {
        status: 200,
        body: enc(
          e.created.length > 0
            ? {
                Id: "c-new",
                Image: "sha256:new",
                Created: new Date(Date.now() + 1000).toISOString(),
                HostConfig: { NetworkMode: "vyre-sbrowsernet" },
                Config: { Env: [] },
              }
            : { Id: "c-old", Image: "sha256:old", HostConfig: { NetworkMode: "bridge" }, Config: { Env: [] } },
        ),
      };
    if (r.method === "GET" && r.path.startsWith("/images/"))
      return {
        status: 200,
        body: enc(
          r.path.includes("sha256%3Aold") || r.path.includes("sha256:old")
            ? { Id: "sha256:old", Created: "2026-11-01T00:00:00Z" }
            : { Id: "sha256:new", Created: "2026-11-12T00:00:00Z" },
        ),
      };
    if (r.method === "GET" && r.path.startsWith("/networks/"))
      return { status: 200, body: enc({ IPAM: { Config: [{ Subnet: "172.30.0.0/16", Gateway: "172.30.0.1" }] } }) };
    return { status: r.path === "/networks/create" ? 201 : 200, body: new Uint8Array() };
  };
  const lines: string[] = [];
  const sb = createDockerSpaceBrowser({ api, http, sleep: async () => {}, log: (m) => lines.push(m), recheckMs: 0 });
  await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
  assert.equal(removed, 0, "busy: not replaced under the agent");
  assert.ok(
    lines.some((l) => /replaced as soon as no agent is using its browser/.test(l)),
    JSON.stringify(lines),
  );
  busy = false;
  await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
  assert.equal(removed, 1, "quiet: replaced");
  assert.equal(e.created.length, 1);
  assert.equal(e.created[0]!.config.HostConfig.NetworkMode, "vyre-sbrowsernet");
});

/** An earlier release's container that runs, seen through an adapter of this release. `rows` is what its browser service says of its profiles at each look. */
async function oldBrowser(rows: () => Array<Record<string, unknown>>, stuckMs?: number) {
  let now = 1_000_000;
  const e = engine((action) => (action === "status" ? ok({ profiles: rows() }) : ok({ ok: true })));
  await e.api.containerStart("vyre-sbrowser");
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const made = { Image: "sha256:new", Created: new Date(Date.now() + 1000).toISOString(), HostConfig: { NetworkMode: "vyre-sbrowsernet" }, Config: { Env: [] } };
  const old = { Image: "sha256:old", HostConfig: { NetworkMode: "bridge" }, Config: { Env: [] } };
  const http = async (r: { method: string; path: string }) => {
    if (r.method === "GET" && r.path === "/containers/vyre-sbrowser/json") return { status: 200, body: enc(e.created.length > 0 ? made : old) };
    if (r.method === "GET" && r.path.startsWith("/images/"))
      return { status: 200, body: enc(r.path.includes("old") ? { Id: "sha256:old", Created: "2026-11-01T00:00:00Z" } : { Id: "sha256:new", Created: "2026-11-12T00:00:00Z" }) };
    if (r.method === "GET" && r.path.startsWith("/networks/")) return { status: 200, body: enc({ IPAM: { Config: [{ Subnet: "172.30.0.0/16", Gateway: "172.30.0.1" }] } }) };
    return { status: r.path === "/networks/create" ? 201 : 200, body: new Uint8Array() };
  };
  const lines: string[] = [];
  const sb = createDockerSpaceBrowser({ api: e.api, http, sleep: async () => {}, log: (m) => lines.push(m), recheckMs: 0, channel: { now: () => now }, ...(stuckMs === undefined ? {} : { stuckMs }) });
  return {
    replaced: () => e.created.length > 0,
    said: (what: RegExp) => lines.filter((l) => what.test(l)).length,
    /** The agent uses its browser, then `ms` pass. */
    async use(ms: number) {
      await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
      now += ms;
    },
  };
}
const profile = (profileId: string, over: Record<string, unknown> = {}) => ({ profileId, running: true, tabs: 1, busy: false, takeover: false, viewers: 0, lastActiveAt: 1, held: 0, paused: false, ...over });

test("a person at a running browser keeps an earlier release, said once; a takeover of one that is not running does not", async () => {
  let running = true;
  const b = await oldBrowser(() => [profile("agt_dex", { takeover: true, running })]);
  await b.use(60 * 60_000);
  await b.use(1000);
  assert.equal(b.replaced(), false);
  assert.equal(b.said(/replaced as soon as/), 1, "said once, not at every look");
  running = false;
  await b.use(1000);
  assert.equal(b.replaced(), true, "nothing runs, so nothing is cut off");
});

test("a step that hangs is waited for 10 minutes, also while the agent goes on using its browser", async () => {
  let step = 0;
  // the agent's own steps beside the hung one move the profile's last-step time at every look
  const b = await oldBrowser(() => [profile("agt_dex", { busy: true, lastActiveAt: ++step })]);
  await b.use(5 * 60_000);
  await b.use(5 * 60_000);
  assert.equal(b.replaced(), false, "not yet");
  await b.use(1000);
  assert.equal(b.replaced(), true);
});

test("a browser seen at rest in between starts its 10 minutes again", async () => {
  let busy = true;
  let held = true;
  const b = await oldBrowser(() => [profile("agt_dex", { busy }), profile("agt_scout", { takeover: held })]);
  await b.use(9 * 60_000);
  busy = false;
  await b.use(9 * 60_000);
  busy = true;
  held = false;
  await b.use(1000);
  assert.equal(b.replaced(), false, "busy again after a rest: not counted from the first time");
});

test("the stuck line is written once, however long somebody else keeps the old browser", async () => {
  const b = await oldBrowser(() => [profile("agt_dex", { busy: true }), profile("agt_scout", { takeover: true })]);
  for (let i = 0; i < 90; i++) await b.use(30_000);
  assert.equal(b.replaced(), false);
  assert.equal(b.said(/stuck/), 1);
});

// Second look (12 Nov): ctl is plain JavaScript that no typecheck sees. It must at least parse.
test("browserd's control program parses (node --check), and the native messaging host is a valid shell script", async () => {
  const { spawnSync } = await import("node:child_process");
  const path = await import("node:path");
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "../../../images/space-browser/browserd");
  const ctl = spawnSync(process.execPath, ["--check", path.join(dir, "ctl")], { encoding: "utf8" });
  assert.equal(ctl.status, 0, ctl.stderr);
  const host = spawnSync("sh", ["-n", path.join(dir, "bridge-host")], { encoding: "utf8" });
  assert.equal(host.status, 0, host.stderr);
});

// Lead, 12 Nov (6c): on a Mac or Windows the daemon runs on the computer itself and Docker is a virtual machine that already resolves host.docker.internal to it; only Linux needs the name given.
test("host.docker.internal is pointed at the network's gateway on Linux only; on macOS and Windows Docker's own answer stays", () => {
  const net = { gateway: "172.29.0.1" };
  const on = (platform: NodeJS.Platform) =>
    browserContainerConfig({ api: {} as DockerApi, platform }, net).HostConfig.ExtraHosts;
  assert.deepEqual(on("linux"), ["host.docker.internal:172.29.0.1"]);
  assert.deepEqual(on("darwin"), []);
  assert.deepEqual(on("win32"), []);
  assert.deepEqual(
    browserContainerConfig({ api: {} as DockerApi, platform: "linux", runner: { ingress: "vyre-vyred" } }, net)
      .HostConfig.ExtraHosts,
    [],
    "behind the runner the daemon is the ingress on the network",
  );
});

// Lead, 12 Nov: lane f-desktop's move treats "a person has the controls" and "the browser is busy" as "try again later" and needs a reason that does not change with the wording.
test("a refusal's reason travels from browserd through ctl to the module: profile_held and profile_busy", async () => {
  const { toolErrorOf } = await import("../impl.ts");
  assert.equal(
    toolErrorOf(`${JSON.stringify({ code: "unavailable", message: "any words at all", reason: "profile_busy" })}\n`, 1)
      .reason,
    "profile_busy",
  );
  assert.equal(
    toolErrorOf(`${JSON.stringify({ code: "paused", message: "other words", reason: "profile_held" })}\n`, 1).reason,
    "profile_held",
  );
  assert.equal(
    toolErrorOf(`${JSON.stringify({ code: "unavailable", message: "x", reason: "made_up" })}\n`, 1).reason,
    undefined,
    "only the known reasons",
  );
  const { spawn } = await import("node:child_process");
  const { createServer } = await import("node:net");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const ctl = path.join(path.dirname(new URL(import.meta.url).pathname), "../../../images/space-browser/browserd/ctl");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctl-r-"));
  const sockPath = path.join(dir, "b.sock");
  const server = createServer((c) => {
    c.once("data", () =>
      c.end(
        `${JSON.stringify({ ok: false, code: "unavailable", message: "This agent's browser is busy", reason: "profile_busy" })}\n`,
      ),
    );
  });
  await new Promise<void>((r) => server.listen(sockPath, () => r()));
  try {
    const err = await new Promise<string>((resolve) => {
      const p = spawn(process.execPath, [ctl, "reset_chrome", "{}"], {
        env: { ...process.env, VYRE_BROWSERD_SOCKET: sockPath },
      });
      let e = "";
      p.stderr.on("data", (d: Buffer) => {
        e += d.toString();
      });
      p.on("exit", () => resolve(e));
    });
    assert.equal(toolErrorOf(err, 1).reason, "profile_busy", "ctl prints it");
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Third look (12 Nov): two suspected flaps in the replacement of an earlier release's container.
test("the container is replaced only one way: an error is never a difference, an older daemon leaves a newer container alone, and the same image with other settings is replaced at most once per start", async () => {
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const run = async (o: {
    container: Record<string, unknown>;
    ours?: Record<string, unknown>;
    theirs?: Record<string, unknown> | "missing";
    netFails?: boolean;
  }) => {
    const e = engine(() => ok({}));
    await e.api.containerStart("vyre-sbrowser");
    let removed = 0;
    const api = {
      ...e.api,
      async containerRemove(id: string) {
        removed += 1;
        await e.api.containerRemove(id);
      },
    };
    const http = async (r: { method: string; path: string }) => {
      if (r.method === "GET" && r.path === "/containers/vyre-sbrowser/json")
        return {
          status: 200,
          body: enc(
            e.created.length > 0
              ? {
                  Image: "sha256:ours",
                  Created: new Date(Date.now() + 1000).toISOString(),
                  HostConfig: { NetworkMode: "vyre-sbrowsernet" },
                  Config: { Env: [] },
                }
              : o.container,
          ),
        };
      if (r.method === "GET" && r.path.startsWith("/images/")) {
        const id = decodeURIComponent(r.path.slice("/images/".length, -"/json".length));
        if (id === "sha256:theirs")
          return o.theirs === "missing"
            ? { status: 404, body: new Uint8Array() }
            : { status: 200, body: enc(o.theirs ?? { Id: "sha256:theirs", Created: "2026-11-01T00:00:00Z" }) };
        return { status: 200, body: enc(o.ours ?? { Id: "sha256:ours", Created: "2026-11-12T00:00:00Z" }) };
      }
      if (r.method === "GET" && r.path.startsWith("/networks/"))
        return o.netFails
          ? { status: 500, body: new Uint8Array() }
          : { status: 200, body: enc({ IPAM: { Config: [{ Subnet: "172.30.0.0/16", Gateway: "172.30.0.1" }] } }) };
      return { status: r.path === "/networks/create" ? 201 : 200, body: new Uint8Array() };
    };
    const sb = createDockerSpaceBrowser({ api, http, sleep: async () => {}, log: () => undefined, platform: "linux" });
    await sb.tool({ profileId: "agt_dex", tool: "chrome_status", args: {}, timeoutMs: 1000 });
    return removed;
  };
  const old = {
    Image: "sha256:theirs",
    Created: "2026-11-01T00:00:00Z",
    HostConfig: { NetworkMode: "bridge" },
    Config: { Env: [] },
  };
  assert.equal(await run({ container: old }), 1, "an older image's container is replaced");
  assert.equal(await run({ container: old, theirs: "missing" }), 1, "one whose image is gone (pruned) too");
  assert.equal(
    await run({ container: old, theirs: { Id: "sha256:theirs", Created: "2026-12-01T00:00:00Z" } }),
    0,
    "a newer image's container is left to the newer daemon",
  );
  assert.equal(
    await run({ container: old, netFails: true }),
    0,
    "the network could not be read: unknown, not different",
  );
  const sameImage = { Image: "sha256:ours", HostConfig: { NetworkMode: "bridge" }, Config: { Env: [] } };
  assert.equal(
    await run({ container: { ...sameImage, Created: "2020-01-01T00:00:00Z" } }),
    1,
    "same image, other settings, made before this daemon started: replaced",
  );
  assert.equal(
    await run({ container: { ...sameImage, Created: new Date(Date.now() + 60_000).toISOString() } }),
    0,
    "made since this daemon started (by the other daemon): left alone",
  );
});

test("keepAlive asks a running service now and then and never starts one", async () => {
  const e = engine((action) => ok({ profiles: [] }));
  const sb = createDockerSpaceBrowser({ api: e.api, user: { uid: 10001, gid: 10001 }, sleep: async () => {} });
  await sb.keepAlive!();
  assert.equal(e.created.length, 0, "no container was made");
  assert.equal(e.execs.length, 0, "and nothing was asked");
  await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
  const before = e.execs.length;
  await sb.keepAlive!();
  assert.equal(e.execs.length, before + 1, "a running one is asked once");
  await sb.keepAlive!();
  assert.equal(e.execs.length, before + 1, "and not again within a few minutes");
});

test("health says how many saved sign-in profiles were not copied from the old shared browser, and that they stay there", async () => {
  const e = engine((action) =>
    action === "status"
      ? ok({
          profiles: [],
          adopt: { copied: ["agt_a"], unproven: ["agt_b", "agt_c"], failed: [{ id: "agt_d", why: "disk full" }] },
        })
      : ok({}),
  );
  const sb = createDockerSpaceBrowser({ api: e.api, user: { uid: 10001, gid: 10001 }, sleep: async () => {} });
  await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
  const h = await sb.health();
  assert.equal(h.ok, true);
  assert.match(h.detail ?? "", /3 saved browser sign-in profiles from the old shared browser were not copied/);
});

test("a Space's long-running browser container mounts only its own volume, never the old shared one; the copy is a one-shot container that mounts the old one read-only", () => {
  const o = { api: {} as DockerApi, name: "vyre-sbrowser-spc_one", adopt: { space: "spc_one", all: true } };
  const run = browserContainerConfig(o);
  assert.deepEqual(
    run.HostConfig.Binds,
    ["vyre-sbrowser-spc_one-data:/data:rw"],
    "no other volume, not even read-only",
  );
  assert.ok(!run.Env.some((x) => x.startsWith("VYRE_BROWSER_ADOPT") || x.startsWith("VYRE_ADOPT")));
  const mig = migrationContainerConfig(o);
  assert.deepEqual(mig.HostConfig.Binds, ["vyre-sbrowser-data:/old-data:ro", "vyre-sbrowser-spc_one-data:/data:rw"]);
  assert.equal(mig.HostConfig.NetworkMode, "none");
  assert.deepEqual(mig.Cmd, ["node", "/opt/browserd/adopt-run.ts"]);
  assert.deepEqual(mig.Env, ["VYRE_ADOPT_SPACE=spc_one", "VYRE_ADOPT_ALL=1"]);
  assert.equal(migrationName("spc_one"), "vyre-sbmig-spc_one");
});

test("the browser waits for the copy of saved sign-ins when the old shared container is there: the one-shot container runs and is removed, and a copy that failed stops the browser from starting", async () => {
  for (const exit of [0, 3]) {
    const e = engine((action) => (action === "status" ? ok({ profiles: [] }) : ok({})));
    const made: string[] = [];
    const real = e.api.containerCreate;
    e.api.containerCreate = async (n, c) => {
      made.push(n);
      return real(n, c);
    };
    const removed: string[] = [];
    const rm = e.api.containerRemove;
    e.api.containerRemove = async (n) => {
      removed.push(n);
      return rm(n);
    };
    const sb = createDockerSpaceBrowser({
      api: e.api,
      user: { uid: 10001, gid: 10001 },
      sleep: async () => {},
      name: "vyre-sbrowser-spc_one",
      adopt: { space: "spc_one", all: false },
      http: async (r: { method: string; path: string }) =>
        r.path === "/containers/vyre-sbrowser/json"
          ? { status: 200, body: new TextEncoder().encode("{}") }
          : r.path.endsWith("/wait")
            ? { status: 200, body: new TextEncoder().encode(JSON.stringify({ StatusCode: exit })) }
            : r.path === "/networks/create"
              ? { status: 201, body: new Uint8Array() }
              : r.path.startsWith("/networks/")
                ? {
                    status: 200,
                    body: new TextEncoder().encode(
                      JSON.stringify({ IPAM: { Config: [{ Subnet: "172.30.0.0/16", Gateway: "172.30.0.1" }] } }),
                    ),
                  }
                : { status: 404, body: new TextEncoder().encode("{}") },
    } as never);
    const go = sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
    if (exit === 0) {
      await go;
      assert.deepEqual(made, ["vyre-sbmig-spc_one", "vyre-sbrowser-spc_one"], "the copy first, then the browser");
    } else {
      // a copy that fails waits twice (the browser is not made), and the third try starts the browser with the profiles that did copy: one corrupt profile never leaves a Space without a browser
      await assert.rejects(go, /waiting to move this Space's saved sign-ins/);
      assert.ok(!made.includes("vyre-sbrowser-spc_one"), "no browser container while a copy is unfinished");
      await assert.rejects(
        sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 }),
        /waiting/,
      );
      assert.ok(!made.includes("vyre-sbrowser-spc_one"), "still not the second time");
      await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
      assert.ok(made.includes("vyre-sbrowser-spc_one"), "the third try starts it");
      assert.equal(made.filter((n) => n === "vyre-sbmig-spc_one").length, 3, "each try ran the copy");
    }
    assert.ok(removed.includes("vyre-sbmig-spc_one"), "the one-shot container is removed either way");
  }
});

test("profiles the copy could not finish are named in the doctor line by agent, and are tried again once beside the running service", async () => {
  let report = { copied: ["agt_a"], unproven: ["agt_u"], failed: [{ id: "agt_bad", why: "unreadable" }] };
  const e = engine((action) => (action === "status" ? ok({ profiles: [], adopt: report }) : ok({})));
  const made: string[] = [];
  const real = e.api.containerCreate;
  e.api.containerCreate = async (n, c) => {
    made.push(n);
    return real(n, c);
  };
  const sb = createDockerSpaceBrowser({
    api: e.api,
    user: { uid: 10001, gid: 10001 },
    sleep: async () => {},
    name: "vyre-sbrowser-spc_one",
    adopt: { space: "spc_one", all: false },
    http: async (r: { method: string; path: string }) =>
      r.path === "/containers/vyre-sbrowser/json"
        ? { status: 200, body: new TextEncoder().encode("{}") }
        : r.path.endsWith("/wait")
          ? { status: 200, body: new TextEncoder().encode(JSON.stringify({ StatusCode: 0 })) }
          : r.path === "/networks/create"
            ? { status: 201, body: new Uint8Array() }
            : r.path.startsWith("/networks/")
              ? {
                  status: 200,
                  body: new TextEncoder().encode(
                    JSON.stringify({ IPAM: { Config: [{ Subnet: "172.30.0.0/16", Gateway: "172.30.0.1" }] } }),
                  ),
                }
              : { status: 404, body: new TextEncoder().encode("{}") },
  } as never);
  await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
  const before = made.filter((n) => n === "vyre-sbmig-spc_one").length;
  const h = await sb.health();
  assert.match(h.detail ?? "", /2 saved browser sign-in profiles.*Agents: agt_u, agt_bad/);
  await sb.keepAlive!();
  assert.equal(
    made.filter((n) => n === "vyre-sbmig-spc_one").length,
    before + 1,
    "the failed ones are tried again by the running service's pass",
  );
  report = { copied: ["agt_a", "agt_bad"], unproven: [], failed: [] } as never;
});

test("a stopped container whose network was removed is made again on the new network and started: no Space is left without a browser by a network prune, and its volume is not touched", async () => {
  const e = engine((action) => (action === "status" ? ok({ profiles: [] }) : ok({})));
  let starts = 0;
  const made: string[] = [];
  const removed: string[] = [];
  const api = e.api;
  const realStart = api.containerStart;
  api.containerStart = async (id) => {
    if (++starts === 1)
      throw new Error("container start failed (404): failed to set up container networking: network abc123 not found");
    return realStart(id);
  };
  const create = api.containerCreate;
  api.containerCreate = async (n, c) => {
    made.push(n);
    return create(n, c);
  };
  const rm = api.containerRemove;
  api.containerRemove = async (n) => {
    removed.push(n);
    return rm(n);
  };
  const sb = createDockerSpaceBrowser({ api, user: { uid: 10001, gid: 10001 }, sleep: async () => {} });
  await sb.tool({ profileId: "agt_dex", tool: "chrome_state", args: {}, timeoutMs: 1000 });
  assert.deepEqual(removed, ["vyre-sbrowser"]);
  assert.equal(made.length, 2, "made, then made again");
  assert.equal(starts, 2);
});

test("a Space's own network is made with a small block of Vyre's range, the next block when Docker says one overlaps, and the shared one without a block", async () => {
  const { makeSpaceBrowserNetwork, spaceNetStart, spaceNetSubnet } = await import("../sbrowser/docker.ts");
  const posts: Array<{ Name: string; IPAM?: { Config: Array<{ Subnet: string; Gateway: string }> } }> = [];
  let refuse = 2;
  const http = async (r: { method: string; path: string; json?: unknown }) => {
    posts.push(r.json as never);
    if (refuse > 0) {
      refuse--;
      return {
        status: 403,
        body: new TextEncoder().encode(
          JSON.stringify({ message: "Pool overlaps with other one on this address space" }),
        ),
      };
    }
    return { status: 201, body: new Uint8Array() };
  };
  await makeSpaceBrowserNetwork(http as never, "vyre-sbrowser-spc_one" + "net");
  assert.equal(posts.length, 3, "two blocks were taken, the third was made");
  const start = spaceNetStart("vyre-sbrowser-spc_onenet");
  assert.deepEqual(
    posts.map((p) => p.IPAM!.Config[0]!.Subnet),
    [0, 1, 2].map((k) => spaceNetSubnet(start + k).subnet),
  );
  for (const p of posts) assert.match(p.IPAM!.Config[0]!.Subnet, /^10\.213\.\d+\.\d+\/28$/);
  // Docker's own pools being full is not "this block is taken": it is reported, not walked through
  const full = async () => ({
    status: 400,
    body: new TextEncoder().encode(
      JSON.stringify({ message: "all predefined address pools have been fully subnetted" }),
    ),
  });
  await assert.rejects(makeSpaceBrowserNetwork(full as never, "vyre-sbrowser-spc_twonet"), /predefined address pools/);
  // the shared network is as before
  posts.length = 0;
  await makeSpaceBrowserNetwork(http as never, "vyre-sbrowsernet").catch(() => undefined);
  assert.equal(posts[0]!.IPAM, undefined);
  // the blocks are 16 apart and stay inside the range
  assert.equal(spaceNetSubnet(0).subnet, "10.213.0.0/28");
  assert.equal(spaceNetSubnet(1).subnet, "10.213.0.16/28");
  assert.equal(spaceNetSubnet(16).subnet, "10.213.1.0/28");
  assert.equal(spaceNetSubnet(4095).subnet, "10.213.255.240/28");
  assert.equal(spaceNetSubnet(4096).subnet, "10.213.0.0/28");
});
