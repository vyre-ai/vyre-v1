// The runner and the Space browser (images/space-browser): the one container `vyre-sbrowser` with its own volume and network, and what the runner refuses for it (privileged, a host folder, a computer's or a
// site's network, a capability, another image or label or name, an archive, a wait). What it lets through reaches Docker with the drop of every capability and the log rotation written in. A fake Docker
// behind the runner records what arrives, as in computers-runner.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createSitesRunner } from "./server.ts";
import {
  SBROWSER_NAME,
  SBROWSER_NET,
  SBROWSER_VOLUME,
  computerName,
  computerNet,
  isSbrowserImage,
  sbrowserAllows,
  sbrowserBody,
  sbmigrationBody,
  sbmigrationAllows,
  sbrowserNetOf,
  sbrowserNetworkBody,
  isSbrowserVolume,
} from "./computers-policy.ts";

const A = "cmt_01a1b2c3-d4e5-4f60-8a7b-0123456789ab";
const SECCOMP = JSON.stringify({ defaultAction: "SCMP_ACT_ERRNO", syscalls: [] });
const good = (over: Record<string, unknown> = {}, h: Record<string, unknown> = {}) => ({
  Image: "vyre/space-browser:1",
  Hostname: SBROWSER_NAME,
  User: "",
  WorkingDir: "/home/browser",
  Cmd: [],
  Env: ["VYRE_BROWSER_MAX_RUNNING=6", "VYRE_BROWSER_IDLE_MINUTES=10"],
  Labels: { "vyre.sbrowser": "1" },
  StopTimeout: 10,
  ...over,
  HostConfig: {
    Binds: [`${SBROWSER_VOLUME}:/data:rw`],
    ReadonlyRootfs: false,
    Tmpfs: { "/tmp": "rw,size=512m", "/dev/shm": "rw,size=1g" },
    CapDrop: ["ALL"],
    CapAdd: [],
    SecurityOpt: ["no-new-privileges:true", `seccomp=${SECCOMP}`],
    Privileged: false,
    NetworkMode: SBROWSER_NET,
    PidMode: "",
    IpcMode: "private",
    UsernsMode: "",
    Devices: [],
    PidsLimit: 2048,
    Memory: 3 * 1024 ** 3,
    MemorySwap: 3 * 1024 ** 3,
    NanoCpus: 2e9,
    Init: true,
    AutoRemove: false,
    Ulimits: [{ Name: "nofile", Soft: 16384, Hard: 32768 }],
    ExtraHosts: [],
    Dns: [],
    ...h,
  },
});

async function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-runner-sbr-"));
  const seen: Array<{ method: string; url: string; body: string }> = [];
  const labels: Record<string, Record<string, string>> = {
    [SBROWSER_NAME]: { "vyre.sbrowser": "1" },
    [computerName(A)]: { "vyre.computer": A, "vyre.agent": "agt_1" },
    site1: { "vyre.site": "sit_01abc", "vyre.kind": "app" },
    vyred: { "vyre.ingress": "1" },
    other: {},
  };
  const fake = http.createServer((q, s) => {
    let b = "";
    q.on("data", (c) => (b += c));
    q.on("end", () => {
      seen.push({ method: q.method ?? "", url: q.url ?? "", body: b });
      const insp = /^\/containers\/([^/]+)\/json$/.exec(q.url ?? "");
      if (insp) {
        const l = labels[insp[1] as string];
        s.writeHead(l ? 200 : 404);
        s.end(JSON.stringify({ Id: insp[1], Config: { Labels: l ?? {} } }));
        return;
      }
      if (/\/exec$/.test(q.url ?? "")) {
        s.writeHead(201);
        s.end(JSON.stringify({ Id: "e".repeat(64) }));
        return;
      }
      s.writeHead(q.url?.includes("/containers/create") ? 201 : 200);
      s.end(JSON.stringify({ Id: "c".repeat(64) }));
    });
  });
  await new Promise<void>((r) => fake.listen(path.join(dir, "docker.sock"), r));
  const runner = createSitesRunner({
    dockerSocket: path.join(dir, "docker.sock"),
    listen: path.join(dir, "runner.sock"),
    token: "t0ken",
  });
  await runner.listening;
  const call = (method: string, p: string, body?: unknown) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const r = http.request(
        {
          socketPath: path.join(dir, "runner.sock"),
          method,
          path: p,
          headers: {
            authorization: "Bearer t0ken",
            ...(data ? { "content-type": "application/json", "content-length": data.length } : {}),
          },
        },
        (res) => {
          let t = "";
          res.on("data", (c) => (t += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: t }));
        },
      );
      r.on("error", reject);
      r.end(data);
    });
  return {
    call,
    seen,
    close: async () => {
      await runner.close();
      fake.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("the Space browser container is refused when it asks for anything it is never given, and nothing refused reaches Docker", async (t) => {
  const w = await world();
  t.after(w.close);
  const create = (body: unknown, name = SBROWSER_NAME) => w.call("POST", `/v1.47/containers/create?name=${name}`, body);
  const refused: Array<[string, unknown, string]> = [
    ["privileged", good({}, { Privileged: true }), "privileged"],
    ["a host folder", good({}, { Binds: ["/etc:/host-etc"] }), "host folders"],
    ["a computer's profile volume", good({}, { Binds: [`${computerName(A)}-profile:/data:rw`] }), "host folders"],
    ["the Docker socket", good({}, { Binds: ["/var/run/docker.sock:/var/run/docker.sock"] }), "host folders"],
    ["the host network", good({}, { NetworkMode: "host" }), "own network"],
    ["the default bridge", good({}, { NetworkMode: "bridge" }), "own network"],
    ["a computer's network", good({}, { NetworkMode: computerNet(A) }), "own network"],
    ["the host pid namespace", good({}, { PidMode: "host" }), "pid"],
    ["a shared ipc namespace", good({}, { IpcMode: "host" }), "ipc"],
    ["a device", good({}, { Devices: [{ PathOnHost: "/dev/sda" }] }), "evices"],
    ["a published port", good({}, { PortBindings: { "7002/tcp": [{ HostPort: "7002" }] } }), "PortBindings"],
    ["SYS_ADMIN", good({}, { CapAdd: ["SYS_ADMIN"] }), "capability"],
    ["capabilities not dropped", good({}, { CapDrop: [] }), "capabilit"],
    ["new privileges allowed", good({}, { SecurityOpt: [`seccomp=${SECCOMP}`] }), "privileges"],
    ["seccomp off", good({}, { SecurityOpt: ["no-new-privileges:true", "seccomp=unconfined"] }), "seccomp"],
    [
      "a seccomp profile that allows all",
      good(
        {},
        { SecurityOpt: ["no-new-privileges:true", `seccomp=${JSON.stringify({ defaultAction: "SCMP_ACT_ALLOW" })}`] },
      ),
      "seccomp",
    ],
    ["no memory cap", good({}, { Memory: 0 }), "memory"],
    ["too much memory", good({}, { Memory: 64 * 1024 ** 3, MemorySwap: 64 * 1024 ** 3 }), "memory"],
    ["swap", good({}, { MemorySwap: 8 * 1024 ** 3 }), "swap"],
    ["no process cap", good({}, { PidsLimit: 0 }), "process"],
    ["too many CPUs", good({}, { NanoCpus: 64e9 }), "CPU"],
    ["extra hosts", good({}, { ExtraHosts: ["evil:10.0.0.1"] }), "extra hosts"],
    ["a tmpfs over /etc", good({}, { Tmpfs: { "/etc": "rw" } }), "tmpfs"],
    ["the agent computer image", good({ Image: "vyre/agent-computer:1" }), "image"],
    ["another image", good({ Image: "alpine:latest" }), "image"],
    ["another label", good({ Labels: { "vyre.sbrowser": "1", "com.docker.compose.service": "vyred" } }), "label"],
    ["the ingress label", good({ Labels: { "vyre.sbrowser": "1", "vyre.ingress": "1" } }), "label"],
    ["a computer's label", good({ Labels: { "vyre.computer": A } }), "vyre.sbrowser"],
    ["no label", good({ Labels: {} }), "vyre.sbrowser"],
    ["an environment variable of its own", good({ Env: ["SECRET=1"] }), "environment"],
    ["a token in the environment", good({ Env: ["VYRE_BROWSER_MAX_RUNNING=6", "VYRE_FILL_TOKEN=abc"] }), "environment"],
    ["another entrypoint", good({ Entrypoint: ["/bin/sh"] }), "Entrypoint"],
  ];
  for (const [what, body, why] of refused) {
    const r = await create(body);
    assert.equal(r.status, 403, `${what}: ${r.body}`);
    assert.match(r.body, new RegExp(why, "i"), what);
  }
  assert.equal((await create(good(), "vyre-sbrowser2")).status, 403, "another name");
  assert.equal((await create(good(), "vyred")).status, 403, "the ingress's name");
  assert.equal(
    (await create(good(), computerName(A))).status,
    403,
    "a computer's name with the Space browser's config",
  );
  assert.equal(w.seen.filter((s) => s.url.includes("/containers/create")).length, 0, "nothing refused reached Docker");
  const ok = await create(good());
  assert.equal(ok.status, 201, ok.body);
  const sent = JSON.parse(w.seen.at(-1)!.body) as { HostConfig: Record<string, unknown> };
  assert.deepEqual(
    [
      sent.HostConfig["CapDrop"],
      sent.HostConfig["CapAdd"],
      sent.HostConfig["Privileged"],
      sent.HostConfig["LogConfig"],
    ],
    [["ALL"], [], false, { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } }],
  );
  const withDigest = await create(good({ Image: `ghcr.io/vyre-ai/space-browser@sha256:${"a".repeat(64)}` }));
  assert.equal(withDigest.status, 201, "the registry copy by digest");
  const released = await create(good({ Image: `ghcr.io/vyre-ai/vyre-browser@sha256:${"c".repeat(64)}` }));
  assert.equal(released.status, 201, "the release's registry copy (vyre-browser) by digest");
});

test("the Space browser's network is its own, joined only by its container and the ingress", async (t) => {
  const w = await world();
  t.after(w.close);
  assert.equal(
    (
      await w.call("POST", "/networks/create", {
        Name: SBROWSER_NET,
        Driver: "bridge",
        Labels: { "vyre.sbrowser": "1" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await w.call("POST", "/networks/create", { Name: SBROWSER_NET, Driver: "bridge", Labels: {} })).status,
    403,
    "no label",
  );
  assert.equal(
    (
      await w.call("POST", "/networks/create", {
        Name: "vyre-sbrowsernet2",
        Driver: "bridge",
        Labels: { "vyre.sbrowser": "1" },
      })
    ).status,
    403,
    "another name",
  );
  assert.equal(
    (await w.call("POST", "/networks/create", { Name: SBROWSER_NET, Driver: "host", Labels: { "vyre.sbrowser": "1" } }))
      .status,
    403,
    "not a bridge",
  );
  assert.equal(
    (await w.call("POST", `/networks/${SBROWSER_NET}/connect`, { Container: SBROWSER_NAME })).status,
    200,
    "its own container",
  );
  assert.equal(
    (
      await w.call("POST", `/networks/${SBROWSER_NET}/connect`, {
        Container: "vyred",
        EndpointConfig: { Aliases: ["vyre-host"] },
      })
    ).status,
    200,
    "the ingress",
  );
  assert.equal(
    (await w.call("POST", `/networks/${SBROWSER_NET}/connect`, { Container: computerName(A) })).status,
    403,
    "an agent computer",
  );
  assert.equal(
    (await w.call("POST", `/networks/${SBROWSER_NET}/connect`, { Container: "site1" })).status,
    403,
    "a site's container",
  );
  assert.equal(
    (await w.call("POST", `/networks/${SBROWSER_NET}/connect`, { Container: "other" })).status,
    403,
    "anything else",
  );
  assert.equal(
    (await w.call("POST", `/networks/${computerNet(A)}/connect`, { Container: SBROWSER_NAME })).status,
    403,
    "the Space browser does not join a computer's network",
  );
  assert.equal((await w.call("GET", `/networks/${SBROWSER_NET}`)).status, 200);
  assert.equal((await w.call("DELETE", `/networks/${SBROWSER_NET}`)).status, 200);
});

test("the Space browser's container may be read, started, stopped, removed and run browserd in, and take Chrome's data into one profile's folder; never read out or waited on", async (t) => {
  const w = await world();
  t.after(w.close);
  for (const [m, p] of [
    ["GET", `/containers/${SBROWSER_NAME}/json`],
    ["POST", `/containers/${SBROWSER_NAME}/start`],
    ["POST", `/containers/${SBROWSER_NAME}/stop?t=10`],
    ["DELETE", `/containers/${SBROWSER_NAME}`],
    ["GET", `/containers/${SBROWSER_NAME}/logs?stdout=1&tail=50`],
  ] as const) {
    assert.equal((await w.call(m, p)).status, 200, `${m} ${p}`);
  }
  assert.equal(
    (
      await w.call("POST", `/containers/${SBROWSER_NAME}/exec`, {
        Cmd: ["/opt/browserd/ctl", "status", "{}"],
        Env: [],
        AttachStdout: true,
        Privileged: true,
      })
    ).status,
    403,
    "an exec is never privileged",
  );
  assert.equal(
    (
      await w.call("POST", `/containers/${SBROWSER_NAME}/exec`, {
        Cmd: ["/opt/browserd/ctl", "status", "{}"],
        Env: [],
        AttachStdout: true,
        Tty: true,
      })
    ).status,
    403,
    "and never a TTY",
  );
  const exec = await w.call("POST", `/containers/${SBROWSER_NAME}/exec`, {
    Cmd: ["/opt/browserd/ctl", "status", "{}"],
    Env: [],
    AttachStdout: true,
    AttachStderr: true,
  });
  assert.equal(exec.status, 201, exec.body);
  const sent = JSON.parse(w.seen.filter((s) => s.url.endsWith("/exec")).at(-1)!.body) as {
    Tty: boolean;
    Privileged: boolean;
  };
  assert.deepEqual([sent.Tty, sent.Privileged], [false, false]);
  assert.equal(
    (await w.call("PUT", `/containers/${SBROWSER_NAME}/archive?path=/data`, {})).status,
    403,
    "no archive over the whole volume",
  );
  assert.equal((await w.call("PUT", `/containers/${SBROWSER_NAME}/archive?path=/data/profiles/../x`, {})).status, 403);
  assert.equal((await w.call("PUT", `/containers/${SBROWSER_NAME}/archive?path=/etc`, {})).status, 403);
  assert.equal(
    (await w.call("GET", `/containers/${SBROWSER_NAME}/archive?path=/data/profiles/agt_dex`)).status,
    403,
    "nothing is read out",
  );
  assert.equal(
    (await w.call("PUT", `/containers/${SBROWSER_NAME}/archive?path=/data/profiles/agt_dex`, {})).status,
    200,
    "Chrome's data goes into one profile's folder",
  );
  assert.equal((await w.call("POST", `/containers/${SBROWSER_NAME}/wait`)).status, 403, "no wait");
  assert.equal((await w.call("POST", `/containers/other/start`)).status, 403, "a container that is not Vyre's");
  assert.equal(sbrowserAllows("exec", "POST", new URLSearchParams()), true);
  assert.equal(sbrowserAllows("archive", "GET", new URLSearchParams("path=/data/profiles/agt_dex")), false);
  assert.equal(sbrowserAllows("archive", "PUT", new URLSearchParams("path=/data/profiles/agt_dex")), true);
});

test("the Space browser image may be fetched and read, by tag or by digest, and no other; its volume may be removed and no other", async (t) => {
  const w = await world();
  t.after(w.close);
  assert.equal(
    (await w.call("POST", "/images/create?fromImage=vyre/space-browser&tag=1")).status,
    403,
    "a bare vyre/... name would be looked for on Docker Hub, which is not Vyre's: never fetched",
  );
  assert.equal(
    (await w.call("POST", "/images/create?fromImage=ghcr.io/vyre-ai/space-browser&tag=1.0.0-rc.23")).status,
    200,
  );
  assert.equal(
    (
      await w.call(
        "POST",
        `/images/create?fromImage=${encodeURIComponent(`ghcr.io/vyre-ai/space-browser@sha256:${"b".repeat(64)}`)}`,
      )
    ).status,
    200,
    "by digest",
  );
  assert.equal((await w.call("POST", "/images/create?fromImage=evil/space-browser&tag=1")).status, 403);
  assert.equal((await w.call("POST", "/images/create?fromImage=ghcr.io/vyre-ai/space-browser-evil&tag=1")).status, 403);
  assert.equal(
    (await w.call("POST", "/images/create?fromImage=ghcr.io/vyre-ai/vyre-browser&tag=1.0.0-rc.23")).status,
    200,
    "the release's registry copy",
  );
  assert.equal(
    (
      await w.call(
        "POST",
        `/images/create?fromImage=${encodeURIComponent(`ghcr.io/vyre-ai/vyre-browser@sha256:${"d".repeat(64)}`)}`,
      )
    ).status,
    200,
    "the release's copy by digest",
  );
  assert.equal((await w.call("POST", "/images/create?fromImage=ghcr.io/vyre-ai/vyre-browser-evil&tag=1")).status, 403);
  assert.equal((await w.call("GET", `/images/${encodeURIComponent("vyre/space-browser:1")}/json`)).status, 200);
  assert.equal((await w.call("GET", `/images/${encodeURIComponent("alpine:latest")}/json`)).status, 403);
  assert.equal((await w.call("DELETE", `/volumes/${SBROWSER_VOLUME}?force=true`)).status, 200);
  assert.equal((await w.call("DELETE", `/volumes/${SBROWSER_VOLUME}2`)).status, 403);
  assert.equal(
    (await w.call("DELETE", `/volumes/vyre-comp-${A.replace(/^cmt_/, "")}-profile`)).status,
    200,
    "a computer's profile volume still goes by its own rule",
  );
  assert.equal(isSbrowserImage("vyre/space-browser:1"), true);
  assert.equal(isSbrowserImage("vyre/agent-computer:1"), false);
});

// Lead, 12 Nov (owner: many agents' browsers on a big server): the runner's bound on the Space browser container follows the host it runs on, read by the runner itself, and stays a bound. A security
// change: a daemon cannot ask its way past it.
test("the Space browser's memory and task caps follow this host (4, 8, 16 and 64 GB), and a body above them is refused whatever the daemon asks", async () => {
  const { sbrowserBody, sbrowserBounds } = await import("./computers-policy.ts");
  const GB = 1024 ** 3;
  const MB = 1024 ** 2;
  // fifth look: never above the host less its headroom, so a 4 GB or 8 GB host is not offered the old 8 GB
  for (const [gb, memMb] of [
    [4, 4096 - 1536],
    [8, 8192 - 1536],
    [16, 16384 - 1536],
    [64, 65536 - 1536],
  ] as const) {
    const host = { memoryBytes: gb * GB };
    const b = sbrowserBounds(host);
    assert.equal(b.memory, memMb * MB, `${gb} GB: memory less what the system keeps, never more`);
    const browsers = Math.floor((memMb - 512) / 256);
    assert.equal(
      b.pids,
      Math.max(2048, 100 + 120 * browsers + 256),
      `${gb} GB: the task cap the browsers of that memory need, with a margin`,
    );
    // exactly at the bound: allowed
    assert.ok(
      "body" in
        sbrowserBody(SBROWSER_NAME, good({}, { Memory: b.memory, MemorySwap: b.memory, PidsLimit: b.pids }), host),
      `${gb} GB at the bound`,
    );
    // above it: refused with a plain reason, though the daemon asked for it
    const memOver = sbrowserBody(SBROWSER_NAME, good({}, { Memory: b.memory + MB, MemorySwap: b.memory + MB }), host);
    assert.ok("why" in memOver && /memory cap of at most/.test(memOver.why), JSON.stringify(memOver));
    const pidsOver = sbrowserBody(
      SBROWSER_NAME,
      good({}, { Memory: b.memory, MemorySwap: b.memory, PidsLimit: b.pids + 1 }),
      host,
    );
    assert.ok("why" in pidsOver && /process cap of at most/.test(pidsOver.why), JSON.stringify(pidsOver));
  }
  // the host is the runner's own reading: a 16 GB body on an 8 GB host is refused, the same body on a 64 GB host is not
  const ask = good({}, { Memory: 14 * GB, MemorySwap: 14 * GB, PidsLimit: 6000 });
  assert.ok("why" in sbrowserBody(SBROWSER_NAME, ask, { memoryBytes: 8 * GB }));
  assert.ok("body" in sbrowserBody(SBROWSER_NAME, ask, { memoryBytes: 64 * GB }));
  // and the bound is the same for the CPU: 4 at most
  assert.ok("why" in sbrowserBody(SBROWSER_NAME, good({}, { NanoCpus: 8e9 }), { memoryBytes: 64 * GB }));
});

const OWN = "vyre-sbrowser-spc_01abc";
const ownBody = (over: Record<string, unknown> = {}, h: Record<string, unknown> = {}) =>
  good({ Hostname: OWN, ...over }, { Binds: [`${OWN}-data:/data:rw`], NetworkMode: sbrowserNetOf(OWN), ...h });

test("a Space's own browser container (vyre-sbrowser-<space id>) is accepted with its own volume and network, and nothing else of the shared names", () => {
  assert.ok("body" in sbrowserBody(OWN, ownBody()), "its own name, volume and network");
  const wrongNet = sbrowserBody(OWN, ownBody({}, { NetworkMode: SBROWSER_NET }));
  assert.ok("why" in wrongNet, "not the shared network");
  const wrongVol = sbrowserBody(OWN, ownBody({}, { Binds: [`${SBROWSER_VOLUME}:/data:rw`] }));
  assert.ok("why" in wrongVol, "not the shared volume as its data");
  assert.ok(
    "why" in sbrowserBody("vyre-sbrowser-x", ownBody({ Hostname: "vyre-sbrowser-x" })),
    "a name with too short a Space id",
  );
  assert.ok(
    "why" in sbrowserBody("vyre-site-spc_01abc", ownBody({ Hostname: "vyre-site-spc_01abc" })),
    "not a Space browser name",
  );
  assert.ok("why" in sbrowserBody(OWN, ownBody({ Hostname: "vyre-sbrowser" })), "its hostname is its own name");
});

test("no browser container mounts the old shared volume, read-only or not: it holds every Space's cookies", () => {
  for (const mode of [":ro", ":rw", ""]) {
    for (const at of ["/old-data", "/data2", "/data"]) {
      const r = sbrowserBody(OWN, ownBody({}, { Binds: [`${OWN}-data:/data:rw`, `${SBROWSER_VOLUME}:${at}${mode}`] }));
      assert.ok("why" in r, `${at}${mode} of the old volume in a Space's own container`);
    }
  }
  assert.ok(
    "why" in
      sbrowserBody(OWN, ownBody({}, { Binds: [`${OWN}-data:/data:rw`, "vyre-sbrowser-spc_other-data:/other:ro"] })),
    "nor another Space's volume",
  );
  assert.ok(
    "why" in
      sbrowserBody(
        SBROWSER_NAME,
        good({}, { Binds: [`${SBROWSER_VOLUME}:/data:rw`, `${SBROWSER_VOLUME}:/old-data:ro`] }),
      ),
  );
  assert.ok(
    "why" in sbrowserBody(OWN, ownBody({ Env: ["VYRE_BROWSER_ADOPT_SPACE=spc_01abc"] })),
    "and no move setting in a browser container",
  );
});

const migBody = (space = "spc_01abc", over: Record<string, unknown> = {}, h: Record<string, unknown> = {}) => ({
  Image: "vyre/space-browser:1",
  Hostname: `vyre-sbmig-${space}`,
  User: "",
  WorkingDir: "/home/browser",
  Cmd: ["node", "/opt/browserd/adopt-run.ts"],
  Env: [`VYRE_ADOPT_SPACE=${space}`, "VYRE_ADOPT_ALL=1"],
  Labels: { "vyre.sbrowser-migrate": space },
  StopTimeout: 10,
  ...over,
  HostConfig: {
    Binds: [`${SBROWSER_VOLUME}:/old-data:ro`, `vyre-sbrowser-${space}-data:/data:rw`],
    ReadonlyRootfs: false,
    Tmpfs: { "/tmp": "rw,size=64m" },
    CapDrop: ["ALL"],
    CapAdd: [],
    SecurityOpt: ["no-new-privileges:true", `seccomp=${SECCOMP}`],
    Privileged: false,
    NetworkMode: "none",
    PidMode: "",
    IpcMode: "private",
    UsernsMode: "",
    Devices: [],
    PidsLimit: 128,
    Memory: 512 * 1024 ** 2,
    MemorySwap: 512 * 1024 ** 2,
    NanoCpus: 1e9,
    Init: true,
    AutoRemove: false,
    Ulimits: [{ Name: "nofile", Soft: 4096, Hard: 8192 }],
    ExtraHosts: [],
    Dns: [],
    ...h,
  },
});

test("the one-shot migration container mounts the old volume read-only and that Space's own volume and nothing else, with no network", () => {
  assert.ok("body" in sbmigrationBody("vyre-sbmig-spc_01abc", migBody()));
  const no = (name: string, b: unknown) => assert.ok("why" in sbmigrationBody(name, b));
  no(
    "vyre-sbmig-spc_01abc",
    migBody("spc_01abc", {}, { Binds: [`${SBROWSER_VOLUME}:/old-data:rw`, "vyre-sbrowser-spc_01abc-data:/data:rw"] }),
  );
  no(
    "vyre-sbmig-spc_01abc",
    migBody("spc_01abc", {}, { Binds: [`${SBROWSER_VOLUME}:/old-data:ro`, "vyre-sbrowser-spc_other-data:/data:rw"] }),
  );
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", {}, { Binds: [`${SBROWSER_VOLUME}:/old-data:ro`] }));
  no(
    "vyre-sbmig-spc_01abc",
    migBody(
      "spc_01abc",
      {},
      { Binds: [`${SBROWSER_VOLUME}:/old-data:ro`, "vyre-sbrowser-spc_01abc-data:/data:rw", "/etc:/e:ro"] },
    ),
  );
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", {}, { NetworkMode: "bridge" }));
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", { Cmd: ["sh", "-c", "cat /old-data/*"] }));
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", { Env: ["VYRE_ADOPT_SPACE=spc_other"] }));
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", { Labels: { "vyre.sbrowser-migrate": "spc_other" } }));
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", { Image: "alpine" }));
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", {}, { Privileged: true }));
  no("vyre-sbmig-spc_01abc", migBody("spc_01abc", {}, { Memory: 4 * 1024 ** 3, MemorySwap: 4 * 1024 ** 3 }));
  no("vyre-sbrowser-spc_01abc", migBody());
  no("vyre-sbmig-x", migBody("x"));
  assert.equal(sbmigrationAllows("exec"), false);
  assert.equal(sbmigrationAllows("archive"), false);
  assert.equal(sbmigrationAllows("wait"), true);
});

test("a Space's own network and volume are the runner's to make and remove by name, and no other name is", () => {
  const net = (Name: string) => sbrowserNetworkBody({ Name, Driver: "bridge", Labels: { "vyre.sbrowser": "1" } });
  assert.ok("body" in net("vyre-sbrowsernet"));
  assert.ok("body" in net("vyre-sbrowser-spc_01abcnet"));
  assert.ok("why" in net("vyre-site-spc_01abcnet"));
  assert.ok("why" in net("vyre-sbrowser-xnet"));
  assert.equal(isSbrowserVolume("vyre-sbrowser-data"), true);
  assert.equal(isSbrowserVolume("vyre-sbrowser-spc_01abc-data"), true);
  assert.equal(isSbrowserVolume("vyre-site-sit_1-postgres-data"), false);
  assert.equal(isSbrowserVolume("vyre-sbrowser-data-data-x"), false);
});

test("a Space's own network may carry one /28 block of Vyre's range and no other address range; the shared network carries none", () => {
  const net = (Name: string, IPAM?: unknown) =>
    sbrowserNetworkBody({
      Name,
      Driver: "bridge",
      Labels: { "vyre.sbrowser": "1" },
      ...(IPAM === undefined ? {} : { IPAM }),
    });
  const block = (Subnet: string, Gateway?: string) => ({
    Driver: "default",
    Config: [{ Subnet, ...(Gateway ? { Gateway } : {}) }],
  });
  const ok = net("vyre-sbrowser-spc_01abcnet", block("10.213.7.48/28", "10.213.7.49"));
  assert.ok("body" in ok);
  assert.deepEqual((ok as { body: { IPAM: unknown } }).body.IPAM, block("10.213.7.48/28", "10.213.7.49"));
  assert.ok("body" in net("vyre-sbrowser-spc_01abcnet", block("10.213.255.240/28")));
  for (const bad of [
    block("10.213.7.48/24"),
    block("10.213.7.50/28"), // not on a 16-address boundary
    block("10.214.7.48/28"), // another range
    block("172.20.0.0/28"),
    block("10.213.7.48/28", "10.213.7.60"), // not the first address
    { Driver: "default", Config: [{ Subnet: "10.213.7.48/28" }, { Subnet: "10.213.7.64/28" }] },
    { Driver: "other", Config: [{ Subnet: "10.213.7.48/28" }] },
    { Driver: "default", Config: [{ Subnet: "10.213.7.48/28", IPRange: "10.213.7.48/29" }] },
  ])
    assert.ok("why" in net("vyre-sbrowser-spc_01abcnet", bad), JSON.stringify(bad));
  assert.ok("why" in net("vyre-sbrowsernet", block("10.213.7.48/28")), "the shared network takes no block");
  assert.ok("body" in net("vyre-sbrowsernet"), "and still works without one");
});

// Every name the product builds, as the real ids make them, through the runner's first look (judge). A Space id is `spc_` and 24 hex: the underscore and the length once got a Space browser's network refused (rc.44, Larkin, 30 Nov).
test("the names the product builds pass the runner's path and name checks with real-shaped ids", async () => {
  const { judge } = await import("./policy.ts");
  const { createHash } = await import("node:crypto");
  const SPACE = "spc_2a7c98c337e1dfd2e05e1aab";
  const AGENT = "agt_01a22cae4fc5456d9ea77cd63eb35322";
  const COMP = "cmt_01a1ade6e04243ed96480a1c828db371";
  const compHex = COMP.replace(/^cmt_/, "");
  const sb = `vyre-sbrowser-${SPACE}`;
  const wsHash = createHash("sha256").update(AGENT).digest("hex").slice(0, 16);
  const req = (method: string, path: string, query = "") => ({ method, path, query: new URLSearchParams(query) });
  const ok = (v: { ok: boolean }, label: string) => assert.equal(v.ok, true, label);
  const no = (v: { ok: boolean }, label: string) => assert.equal(v.ok, false, label);
  // the Space's own browser: network, join, volume, container
  ok(judge(req("GET", `/networks/${sb}net`)), "read the Space browser network");
  ok(judge(req("POST", `/networks/${sb}net/connect`)), "join the ingress to it");
  ok(judge(req("DELETE", `/networks/${sb}net`)), "remove it");
  ok(judge(req("POST", "/networks/vyre-sbrowsernet/connect")), "the shared one");
  ok(judge(req("DELETE", `/volumes/${sb}-data`)), "remove its volume");
  ok(judge(req("POST", "/containers/create", `name=${sb}`)), "create its container");
  ok(judge(req("POST", "/containers/create", `name=vyre-sbmig-${SPACE}`)), "create the migration container");
  ok(judge(req("POST", `/containers/${sb}/start`)), "start it");
  // an agent's workspace and its parts
  ok(judge(req("POST", "/containers/create", `name=vyre-ws-${AGENT}`)), "create a workspace");
  ok(judge(req("POST", "/containers/create", `name=vyre-wsinit-${AGENT}`)), "create a workspace init");
  ok(judge(req("POST", `/networks/vyre-wsnet-${wsHash}/connect`)), "join a workspace network");
  ok(judge(req("DELETE", `/volumes/vyre-ws-${AGENT}-home`)), "remove a workspace home");
  ok(judge(req("DELETE", `/volumes/vyre-ws-${AGENT}-files`)), "remove a workspace files volume");
  ok(judge(req("DELETE", `/volumes/vyre-ws-${AGENT}-people`)), "remove a workspace people volume");
  no(judge(req("DELETE", `/volumes/vyre-ws-${AGENT}-other`)), "no other workspace volume");
  // an agent's computer and its parts
  ok(judge(req("POST", "/containers/create", `name=vyre-comp-${compHex}`)), "create a computer");
  ok(judge(req("POST", "/containers/create", `name=vyre-comp-${compHex}-home-rm`)), "create the home helper");
  ok(
    judge(req("POST", `/networks/vyre-compnet-${compHex.replace(/-/g, "").slice(-16)}/connect`)),
    "join a computer network",
  );
  ok(judge(req("DELETE", `/volumes/vyre-comp-${compHex}-profile`)), "remove a computer profile volume");
  // a site's
  ok(judge(req("POST", "/networks/vyre-site-0123456789abcdef/connect")), "join a site network");
  // a name that is none of ours is still refused
  no(judge(req("POST", "/networks/bridge/connect")), "the default bridge");
  no(judge(req("POST", "/networks/vyre-server_default/connect")), "the server's own network");
  no(judge(req("POST", `/networks/vyre-other-${SPACE}net/connect`)), "a stranger's name");
  no(judge(req("POST", "/containers/create", `name=vyre-sbrowser-${SPACE}x/y`)), "a path in a name");
});
