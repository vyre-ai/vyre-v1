// The Docker adapter of the Space browser: one container `vyre-sbrowser` per Space host from images/space-browser, a named volume for the profiles at /data, and browserd inside, which this adapter talks
// to by running its control program (`docker exec <container> /opt/browserd/ctl <action> '<json>'`, one JSON object on stdout, a refusal is {"code","message"} on stderr with a non-zero exit), the same way
// the agent computer's host talks to agentd (modules/computers/impl.ts). The container is started on the first browser tool and stays up: it holds nothing while no profile runs a browser.
//
// TRUST MODEL (sixth look, 12 Nov). Two Spaces whose daemons run on one Docker engine share this one container and its volume; their profiles are kept apart by agent id and by the Space each profile's
// folder records. browserd asks no proof of Space for any control action (tool, status, takeover, give_back, sessions, sign_out, screenshot, download_read, forget, purge_space, mark_space, close_other):
// whoever can run `ctl` in the container is trusted, and that is the daemons on this engine (through Docker or the runner) and root on the host. A daemon could therefore read or remove another
// Space's profile by id; the Space's module filters what its people see and which profiles it acts on, never browserd. That is the line: a shared container trusts the daemons on its engine equally.
// Behind the runner this matters only if two Spaces share one runner engine, which is not the Team server layout. Proof of Space in browserd is a later step, not this release's.
import { mintId } from "../../../lib/ids.ts";
import { channelAddressOk } from "./channel-address.ts";
export { channelAddressOk };
import { doorEnv } from "../../../lib/internet-door.ts";
import { networkInternal } from "../door-box.ts";
import { NOT_FETCHED_REASON, fetchableImage } from "../../../sandbox/src/docker.ts";
import type { ContainerConfig, DockerApi, DockerHttp } from "../../../sandbox/src/docker.ts";
import { computerSeccomp, reviewComputerConfig, toolErrorOf } from "../impl.ts";
import { browserService, browserSlots, browserTasks, LIMITS } from "../capacity.ts";
import { cpus, totalmem } from "node:os";
import { request as httpRequest } from "node:http";
import { ToolError } from "../handlers/tools/common.ts";
import type { BrowserAnswer, BrowserPointer, BrowserTab, BrowserToolCall, ProfileRow, SpaceBrowser } from "./port.ts";

export const DEFAULT_BROWSER_IMAGE = "vyre/space-browser:1";
export const BROWSERD_CTL = "/opt/browserd/ctl";
export const BROWSER_DATA_GUEST = "/data";
/** Where the old shared volume is mounted, read-only, in the one-shot migration container (never in a browser container). */
export const OLD_DATA_GUEST = "/old-data";
import { BROWSER_CONTAINER } from "./names.ts";
export { BROWSER_CONTAINER };
export const BROWSER_NETWORK = "vyre-sbrowsernet";
/** The network of a Space browser container: `vyre-sbrowsernet` for the usual one, `<name>net` for another (a test's). */
/**
 * A Space's own browser network gets an explicit small subnet (rc.44): a /28 out of 10.213.0.0/16, which holds 4,096 of them. Without one Docker takes the next block of its default pools for each network, and
 * those run out after about 30 networks ("all predefined address pools have been fully subnetted"): a server with 30 Spaces could not start a browser. A /28 holds the browser, the ingress and the gateway. The
 * block a network takes starts from its name and moves on when Docker says it overlaps another network or a route of the host.
 */
export const SPACE_NET_BASE = "10.213";
export const SPACE_NET_BLOCKS = 4096;
export function spaceNetSubnet(index: number): { subnet: string; gateway: string } {
  const i = ((index % SPACE_NET_BLOCKS) + SPACE_NET_BLOCKS) % SPACE_NET_BLOCKS;
  const third = Math.floor(i / 16);
  const fourth = (i % 16) * 16;
  return { subnet: `${SPACE_NET_BASE}.${third}.${fourth}/28`, gateway: `${SPACE_NET_BASE}.${third}.${fourth + 1}` };
}
/** Where a name starts looking for its block: spread over the range, the same each time. */
export function spaceNetStart(name: string): number {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h % SPACE_NET_BLOCKS;
}
/** Make a Space browser network: the shared one (no explicit subnet, as before) or a Space's own with its small block. Safe to call again. */
export async function makeSpaceBrowserNetwork(http: DockerHttp, name: string, internal = false): Promise<void> {
  const shared = name === BROWSER_NETWORK;
  const start = spaceNetStart(name);
  for (let k = 0; k < (shared ? 1 : 96); k++) {
    const block = shared ? null : spaceNetSubnet(start + k);
    const made = await http({
      method: "POST",
      path: "/networks/create",
      json: {
        Name: name,
        Driver: "bridge",
        CheckDuplicate: true,
        Labels: { "vyre.sbrowser": "1" },
        ...(internal ? { Internal: true } : {}),
        ...(block ? { IPAM: { Driver: "default", Config: [{ Subnet: block.subnet, Gateway: block.gateway }] } } : {}),
      },
    });
    if (made.status === 201 || made.status === 409) return;
    const said = bodyText(made.body);
    // this block is taken (another network, or a route of the host): the next one
    if (!shared && /overlap|already in use|pool/i.test(said) && !/predefined address pools/i.test(said)) continue;
    throw new ToolError("unavailable", `The Space browser's network was not made (${made.status}: ${said})`);
  }
  throw new ToolError("unavailable", "The Space browser's network was not made: no free block was found in its range.");
}

export const browserNetworkOf = (name: string | undefined): string =>
  name === undefined || name === "vyre-sbrowser" ? BROWSER_NETWORK : `${name}net`;
const MAX_ARG = 125_000;
/** How much of a page's file goes in one call, leaving room for the rest of it. */
const PIECE = 100_000;

// ---- the open line to browserd (lane r42-computer, 19 Nov 2026) ----
// One `docker exec` plus a new Node process for `ctl` cost 131 ms before a call did anything (box C, Bengaluru; perf/computer/measure-browser.ts). With `channel` on, the adapter asks `ctl channel`
// once for a key and then posts each call to browserd's own port (images/space-browser/browserd/control.ts), the same port the live view is relayed from. The key comes only through `ctl`, so the
// trust model above does not move. What keeps an act from happening twice stays as it was: a post that made no connection never reached browserd and goes through `ctl` instead; a post that was sent
// and then lost is an error to the caller, never a repeat. Each post is a connection of its own, so a call is never written to a connection browserd has just closed.

/** A post that made no connection: the call never reached browserd, so asking another way is safe. */
export class NotSent extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotSent";
  }
}
export type ChannelPost = (a: {
  url: string;
  key: string;
  body: Record<string, unknown>;
  timeoutMs: number;
}) => Promise<{ status: number; body: Record<string, unknown> }>;
export interface ChannelOptions {
  /** How a call is posted. Default: node:http, one connection per call. */
  post?: ChannelPost;
  now?: () => number;
  /** How long the channel rests after a post that made no connection, before it is tried again. Doubles with each failure in a row, up to ten minutes. Default one minute. */
  restMs?: number;
  /** How long a connection may take before the call goes through `ctl` instead (a Docker whose containers the server cannot reach by address, as on macOS). Default 400 ms. */
  connectMs?: number;
}

/** One POST on a connection of its own. Rejects with NotSent when no connection was made; with a plain error when the connection was made and the answer never came. */
export function httpChannelPost(connectMs = 400): ChannelPost {
  return (a) =>
    new Promise((resolve, reject) => {
      const payload = Buffer.from(JSON.stringify(a.body));
      let connected = false;
      let settled = false;
      const done = (f: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        f();
      };
      const req = httpRequest(a.url, {
        method: "POST",
        agent: false,
        timeout: a.timeoutMs,
        headers: {
          "content-type": "application/json",
          "content-length": payload.length,
          "x-vyre-control": a.key,
          connection: "close",
        },
      });
      const connectTimer = setTimeout(() => {
        if (!connected) req.destroy(new NotSent("no connection to browserd in time"));
      }, connectMs);
      req.on("socket", (sock) => {
        sock.once("connect", () => {
          connected = true;
          clearTimeout(connectTimer);
        });
      });
      req.on("timeout", () => req.destroy(new Error("browserd did not answer in time")));
      req.on("error", (e: Error) => done(() => reject(connected || e instanceof NotSent ? e : new NotSent(e.message))));
      req.on("response", (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("error", (e: Error) => done(() => reject(e)));
        res.on("end", () =>
          done(() => {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
              if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("not an object");
              resolve({ status: res.statusCode ?? 0, body });
            } catch {
              reject(new Error("browserd answered with something that is not JSON"));
            }
          }),
        );
      });
      req.end(payload);
    });
}

export interface DockerSpaceBrowserOptions {
  api: DockerApi;
  image?: string;
  /**
   * Move saved sign-ins from the old shared container's volume into this one's (rc.44, browserd adopt.ts): this Space's id, and whether every profile on the old volume that names no Space is this Space's (a host with
   * one Space). Set only for a per-Space container. When the old container exists it is stopped (so no Chromium writes while the copy reads), and the copy runs in a one-shot container of the same image that mounts
   * the old volume read-only and this Space's volume read-write and exits (migrationConfig). The Space's long-running container never mounts the old volume: it holds every Space's cookies.
   */
  adopt?: { space: string; all: boolean; from?: string };
  /** Container name. Default `vyre-sbrowser`; the volume is `<name>-data`. */
  name?: string;
  cmd?: readonly string[];
  limits?: Partial<{ cpus: number; memoryMb: number; pids: number }>;
  user?: { uid: number; gid: number };
  /**
   * An upper bound an admin may set on how many browsers run at once (VYRE_BROWSER_MAX_RUNNING). Without it the number comes from memory: the container gets the host's memory budget (its memory less what
   * the OS and Vyre keep, up to the runner's 8 GB) and browserd runs as many browsers as that holds, 256 MB each (owner, 12 Nov).
   */
  maxRunning?: number;
  /** The host's memory and cores the container is sized from. Default: this computer's. */
  host?: { memoryMb: number; cpus: number };
  /** Minutes of quiet before a profile's browser stops. Default 10. */
  idleMinutes?: number;
  /** How often browserd looks for quiet profiles, in seconds. Default 30. */
  sweepSeconds?: number;
  /** Minutes with nothing asking browserd before it closes every browser and the container stops (its daemon is gone). Default 720: the container stays up while its daemon runs, only a profile's Chromium sleeps. */
  orphanMinutes?: number;
  /**
   * Raw Engine access: for the image pull and the service's own network. With it the container is on a network of its own (with or without the runner), so the daemon knows a request from it by its
   * subnet and lets it reach only the Vault channel (computerSubnets). Without it the image must already be on the machine and the container uses the default bridge.
   */
  http?: DockerHttp;
  /**
   * Run behind the container runner (a Team server: vyred holds no Docker socket). The container then gets a network of its own, `vyre-sbrowsernet`, so it cannot reach an agent computer or a site, and the
   * ingress (vyred) joins it under `alias` so the browser can reach the one route it posts to (the Vault channel).
   */
  runner?: { ingress?: string; alias?: string };
  /** The proxy address the browser is told while the Space has an "Internet address" set, null while none is. Behind the runner only: its network then has no road out. */
  door?: () => string | null;
  sleep?: (ms: number) => Promise<void>;
  startTimeoutMs?: number;
  /** Where the adapter says what it does to the container (replacing one of an earlier release). Default: stderr. */
  log?: (m: string) => void;
  /** How long a container of an earlier release that was busy is used before the next look. Default 30 seconds. */
  recheckMs?: number;
  /** A profile of an earlier release's browser that is busy at every look for this long has a step that is stuck and no longer waited for. Default 10 minutes (no step takes longer than about two). */
  stuckMs?: number;
  /** Where the daemon runs (default: this process's). On macOS and Windows, Docker is a virtual machine that resolves host.docker.internal to the host itself; only on Linux does the name need to be given. */
  platform?: NodeJS.Platform;
  /** The open line to browserd: calls are posted to its own port instead of one `docker exec` each, with `ctl` as the way back. Off unless asked for; the server's binding asks for it. */
  channel?: boolean | ChannelOptions;
}

/** The host's memory in whole MB, rounded DOWN: the runner bounds the container by the same whole-MB floor (sbrowserBounds), and a rounded-up megabyte on a host with a fraction of one above .5 was refused (box D, 30 Nov). */
export const hostMemoryMb = (bytes: number): number => Math.floor(bytes / 1048576);

/** `net`: the service's own network was made, and (without the runner) the address of the host on it, which `host.docker.internal` names so the Vault channel is reached on that network. */
export function browserContainerConfig(o: DockerSpaceBrowserOptions, net?: { gateway?: string }): ContainerConfig {
  const name = o.name ?? "vyre-sbrowser";
  // with an admin's bound: up to that many browsers, each half its cap of the service's memory (a browser bursts to its cap when the host has room, capacity.ts LIMITS.browser) on top of a base for browserd.
  // Without one: the host's memory budget (less what the OS and Vyre keep, capacity.ts HEADROOM_MB), and half the host's cores up to 4; browserd fits browsers into it.
  const host = o.host ?? { memoryMb: hostMemoryMb(totalmem()), cpus: cpus().length };
  const many = o.maxRunning;
  const limits =
    many !== undefined
      ? {
          cpus: Math.min(4, Math.max(1, Math.round((many * LIMITS.browser.cpus) / 2))),
          memoryMb: Math.min(8192, 512 + Math.round((many * LIMITS.browser.memoryMb) / 2)),
          pids: 2048,
          ...o.limits,
        }
      : {
          cpus: Math.min(4, Math.max(1, Math.floor(host.cpus / 2))),
          memoryMb: browserService(host.memoryMb).memoryMb,
          pids: 2048,
          ...o.limits,
        };
  // the task cap follows the memory (capacity.ts browserService, the one budget). Behind the runner these are the numbers its policy allows for this host (host/src/sites-runner/computers-policy.ts sbrowserBounds)
  if (many === undefined && o.limits?.pids === undefined) limits.pids = browserTasks(limits.memoryMb);
  const memory = Math.round(limits.memoryMb * 1024 * 1024);
  const uid = o.user?.uid ?? 10001;
  const gid = o.user?.gid ?? 10001;
  return {
    Image: o.image ?? DEFAULT_BROWSER_IMAGE,
    Hostname: name,
    User: "",
    WorkingDir: "/home/browser",
    Cmd: [...(o.cmd ?? [])],
    Env: [
      ...(o.maxRunning !== undefined ? [`VYRE_BROWSER_MAX_RUNNING=${o.maxRunning}`] : []),
      `VYRE_BROWSER_IDLE_MINUTES=${o.idleMinutes ?? 10}`,
      ...(o.sweepSeconds !== undefined ? [`VYRE_BROWSER_SWEEP_SECONDS=${o.sweepSeconds}`] : []),
      // the service stays up while its daemon is (the daemon asks it every few minutes, keepAlive below); it ends itself only after this long with nobody asking, so a daemon that is gone for good does not leave it running for ever
      `VYRE_BROWSER_ORPHAN_MINUTES=${o.orphanMinutes ?? 720}`,
      ...doorEnv(o.runner ? (o.door?.() ?? null) : null),
    ],
    Labels: { "vyre.sbrowser": "1" },
    StopTimeout: 10,
    HostConfig: {
      Binds: [`${name}-data:${BROWSER_DATA_GUEST}:rw`],
      ReadonlyRootfs: false,
      Tmpfs: {
        "/tmp": `rw,nosuid,nodev,noexec,size=512m,uid=${uid},gid=${gid},mode=1777`,
        "/dev/shm": "rw,nosuid,nodev,noexec,size=1g",
      },
      CapDrop: ["ALL"],
      CapAdd: [],
      SecurityOpt: ["no-new-privileges:true", `seccomp=${computerSeccomp()}`],
      Privileged: false,
      NetworkMode: o.runner || net ? browserNetworkOf(o.name) : "bridge",
      PidMode: "",
      IpcMode: "private",
      UsernsMode: "",
      Devices: [],
      PidsLimit: limits.pids,
      Memory: memory,
      MemorySwap: memory,
      NanoCpus: Math.round(limits.cpus * 1e9),
      Init: true,
      AutoRemove: false,
      Ulimits: [
        { Name: "nofile", Soft: 16384, Hard: 32768 },
        { Name: "core", Soft: 0, Hard: 0 },
      ],
      LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } },
      // behind the runner the daemon is the ingress on the network under its alias. Without it the daemon is the host: on Linux the name does not exist by itself and is pointed at the network's own gateway,
      // so the request arrives on that network; on macOS and Windows Docker's virtual machine resolves it to the host already, and it is left as Docker has it (pointing it inside the VM would break fills)
      ExtraHosts:
        !o.runner && net?.gateway && (o.platform ?? process.platform) === "linux"
          ? [`host.docker.internal:${net.gateway}`]
          : [],
      Dns: [],
    },
  };
}

/** The one-shot container that copies a Space's saved sign-ins (browserd adopt-run.ts): the old shared volume read-only, this Space's own volume read-write, no network, the same image, gone when it ends. */
export function migrationContainerConfig(o: DockerSpaceBrowserOptions): ContainerConfig {
  const adopt = o.adopt!;
  const name = o.name ?? "vyre-sbrowser";
  const old = adopt.from ?? BROWSER_CONTAINER;
  const memory = 512 * 1024 * 1024;
  return {
    Image: o.image ?? DEFAULT_BROWSER_IMAGE,
    Hostname: migrationName(adopt.space),
    User: "",
    WorkingDir: "/home/browser",
    Cmd: ["node", "/opt/browserd/adopt-run.ts"],
    Env: [`VYRE_ADOPT_SPACE=${adopt.space}`, ...(adopt.all ? ["VYRE_ADOPT_ALL=1"] : [])],
    Labels: { "vyre.sbrowser-migrate": adopt.space },
    StopTimeout: 10,
    HostConfig: {
      Binds: [`${old}-data:${OLD_DATA_GUEST}:ro`, `${name}-data:${BROWSER_DATA_GUEST}:rw`],
      ReadonlyRootfs: false,
      Tmpfs: { "/tmp": "rw,nosuid,nodev,noexec,size=64m,uid=10001,gid=10001,mode=1777" },
      CapDrop: ["ALL"],
      CapAdd: [],
      SecurityOpt: ["no-new-privileges:true", `seccomp=${computerSeccomp()}`],
      Privileged: false,
      NetworkMode: "none",
      PidMode: "",
      IpcMode: "private",
      UsernsMode: "",
      Devices: [],
      PidsLimit: 128,
      Memory: memory,
      MemorySwap: memory,
      NanoCpus: 1e9,
      Init: true,
      AutoRemove: false,
      Ulimits: [{ Name: "nofile", Soft: 4096, Hard: 8192 }],
      LogConfig: { Type: "json-file", Config: { "max-size": "1m", "max-file": "1" } },
      ExtraHosts: [],
      Dns: [],
    },
  };
}
/** The migration container's name: `vyre-sbmig-<space id>`. */
export const migrationName = (space: string): string => `vyre-sbmig-${space}`;

const bodyText = (b: Uint8Array): string => {
  const t = new TextDecoder().decode(b);
  try {
    return String((JSON.parse(t) as { message?: string }).message ?? t).slice(0, 200);
  } catch {
    return t.slice(0, 200);
  }
};
const decode64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createDockerSpaceBrowser(o: DockerSpaceBrowserOptions): SpaceBrowser {
  const name = o.name ?? "vyre-sbrowser";
  const sleep = o.sleep ?? realSleep;
  const netName = browserNetworkOf(o.name);
  let up: Promise<void> | null = null;
  // the service's network as the Engine reports it: the daemon refuses every route but the Vault channel to a request from it
  let subnet: string | null = null;
  // the open line to browserd (below): the address and key in use, one asking shared by calls that arrive together, and how long the line rests after it could not be reached
  let chan: { url: string; key: string } | null = null;
  let opening: Promise<{ url: string; key: string } | null> | null = null;
  let restUntil = 0;
  let failsInARow = 0;

  async function exec(action: string, body: Record<string, unknown>): Promise<BrowserAnswer> {
    const arg = JSON.stringify(body);
    if (arg.length > MAX_ARG) throw new ToolError("bad_input", "That call is too large to send to the browser.");
    const r = await o.api.exec(name, {
      cmd: [BROWSERD_CTL, action, arg],
      env: [],
      ...(o.user ? { user: `${o.user.uid}:${o.user.gid}` } : {}),
    });
    if (r.exitCode !== 0) throw toolErrorOf(r.stderr, r.exitCode);
    const text = r.stdout.trim();
    if (text === "") return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ToolError("unavailable", "The Space browser answered with something that is not JSON.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      throw new ToolError("unavailable", "The Space browser answered with something that is not an object.");
    return parsed as BrowserAnswer;
  }

  /** What the Engine says of the service's network: its subnet and the host's address on it; null when it is not there. */
  async function learnNetwork(): Promise<{ subnet: string; gateway?: string } | null> {
    if (!o.http) return null;
    try {
      const r = await o.http({ method: "GET", path: `/networks/${netName}` });
      if (r.status !== 200) return null;
      const cfg = (
        JSON.parse(new TextDecoder().decode(r.body)) as {
          IPAM?: { Config?: Array<{ Subnet?: string; Gateway?: string }> };
        }
      ).IPAM?.Config?.find((c) => c.Subnet && /^\d+\.\d+\.\d+\.\d+\/\d+$/.test(c.Subnet));
      if (!cfg?.Subnet) return null;
      subnet = cfg.Subnet;
      return { subnet: cfg.Subnet, ...(cfg.Gateway ? { gateway: cfg.Gateway } : {}) };
    } catch {
      return null;
    }
  }

  // what the internet setting was when the container and network were last made or checked
  let behindDoor: boolean | undefined;
  /** A container made under the other internet setting goes, with its network, before anything uses it: never "at the next quiet moment". Profiles stay on the volume. */
  async function dropIfOtherSetting(): Promise<void> {
    if (!o.runner || !o.door || !o.http) return;
    const want = Boolean(o.door());
    if (behindDoor === want) return;
    const internal = await networkInternal(o.http, netName);
    if (internal !== null && internal !== want) {
      await o.api.containerStop(name, 10).catch(() => null);
      await engineStep("remove the container made under the other internet setting", () => o.api.containerRemove(name), GONE);
      if (o.runner.ingress)
        await o.http({ method: "POST", path: `/networks/${netName}/disconnect`, json: { Container: o.runner.ingress, Force: true } }).catch(() => null);
      const gone = await o.http({ method: "DELETE", path: `/networks/${netName}` });
      if (gone.status !== 204 && gone.status !== 200 && gone.status !== 404)
        throw new ToolError("unavailable", `The Space browser's old network would not go (${gone.status}).`);
      current = false;
      subnet = null;
      chan = null;
    }
    behindDoor = want;
  }

  /** The service's own network (behind the runner with the ingress joined): made once, again if it is gone. */
  async function makeNetwork(): Promise<{ gateway?: string } | undefined> {
    if (!o.http) return undefined;
    await makeSpaceBrowserNetwork(o.http, netName, Boolean(o.runner && o.door?.()));
    if (o.runner?.ingress) {
      const joined = await o.http({
        method: "POST",
        path: `/networks/${netName}/connect`,
        json: { Container: o.runner.ingress, EndpointConfig: { Aliases: [o.runner.alias ?? "vyre-host"] } },
      });
      if (joined.status !== 200 && joined.status !== 403 && !/already exists/i.test(bodyText(joined.body)))
        throw new ToolError(
          "unavailable",
          `vyred could not join the Space browser's network (${joined.status}: ${bodyText(joined.body)})`,
        );
      if (joined.status === 403 && !/already/i.test(bodyText(joined.body)))
        throw new ToolError(
          "unavailable",
          `The runner refused to join vyred to the Space browser's network: ${bodyText(joined.body)}`,
        );
    }
    const n = await learnNetwork();
    return n?.gateway ? { gateway: n.gateway } : {};
  }

  // ---- the container is of this release ----
  // A Space that ran the Space browser before an update keeps its container (and with it the old browserd, its policy and its network) unless something replaces it. What a container was made from is
  // read back from the Engine (its image id and the settings this adapter gives it) and compared with what this release would make; a container that differs is replaced, at once when no profile is busy
  // and nobody has the controls, otherwise at the first quiet moment. The volume stays, so every profile keeps its sign-ins. (A label would say it more simply, but the runner allows the Space browser no
  // label beyond vyre.sbrowser=1, host/src/sites-runner/computers-policy.ts.)
  const log =
    o.log ??
    ((m: string): void => {
      process.stderr.write(`space browser: ${m}\n`);
    });
  let current = false;
  let recheckAt = 0;
  const startedAt = Date.now();
  const sorted = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).sort() : []);
  const envKeys = (env: readonly string[]): Set<string> => new Set(env.map((e) => e.split("=")[0]!));
  const revision = (x: {
    image: string;
    net: string;
    hosts: unknown;
    env: string[];
    binds: unknown;
    memory: number;
    cpus: number;
    security: unknown;
  }): string =>
    JSON.stringify([
      x.image,
      x.net,
      sorted(x.hosts),
      x.env.slice().sort(),
      sorted(x.binds),
      x.memory,
      x.cpus,
      sorted(x.security),
    ]);
  /** The Engine's answer: the object, "missing" on a 404, or null when it could not be read (an error is not an answer). */
  async function jsonOf(path: string): Promise<Record<string, unknown> | "missing" | null> {
    if (!o.http) return null;
    try {
      const r = await o.http({ method: "GET", path });
      if (r.status === 404) return "missing";
      return r.status === 200 ? (JSON.parse(new TextDecoder().decode(r.body)) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  const createdMs = (v: unknown): number => {
    const t = Date.parse(String(v ?? ""));
    return Number.isFinite(t) ? t : 0;
  };
  /**
   * null: unknown (no raw access, or something could not be read), and unknown is never "different": nothing is replaced on an error, the next look tries again. "other" goes only one way, so two
   * daemons on one computer that share the container never take turns replacing it (third look, 12 Nov):
   *   - a different image is replaced only by a newer one (by the image's build time); a daemon of an older release leaves a newer container alone;
   *   - with the same image, different settings replace it only when the container was made before this daemon started, so each daemon replaces it at most once per start.
   */
  async function releaseOf(
    config: ContainerConfig,
    net: { gateway?: string } | undefined,
  ): Promise<"missing" | "same" | "other" | null> {
    if (!o.http) return null;
    const c = await jsonOf(`/containers/${name}/json`);
    if (c === "missing") return "missing";
    if (!c) return null;
    // the settings this release would make depend on the network's gateway (Linux, no runner): when the network could not be read, the comparison would be wrong
    if (!o.runner && (o.platform ?? process.platform) === "linux" && !net?.gateway) return null;
    const img = await jsonOf(`/images/${encodeURIComponent(config.Image)}/json`);
    if (!img || img === "missing" || typeof img["Id"] !== "string") return null;
    const hc = (c["HostConfig"] ?? {}) as Record<string, unknown>;
    const cc = (c["Config"] ?? {}) as Record<string, unknown>;
    const ours = envKeys(config.Env);
    const want = revision({
      image: img["Id"],
      net: config.HostConfig.NetworkMode,
      hosts: config.HostConfig.ExtraHosts,
      env: [...config.Env],
      binds: config.HostConfig.Binds,
      memory: config.HostConfig.Memory,
      cpus: config.HostConfig.NanoCpus,
      security: config.HostConfig.SecurityOpt,
    });
    const have = revision({
      image: String(c["Image"] ?? ""),
      net: String(hc["NetworkMode"] ?? ""),
      hosts: hc["ExtraHosts"] ?? [],
      env: sorted(cc["Env"]).filter((e) => ours.has(e.split("=")[0]!)),
      binds: hc["Binds"] ?? [],
      memory: Number(hc["Memory"] ?? 0),
      cpus: Number(hc["NanoCpus"] ?? 0),
      security: hc["SecurityOpt"] ?? [],
    });
    if (want === have) return "same";
    if (String(c["Image"] ?? "") !== img["Id"]) {
      const theirs = await jsonOf(`/images/${encodeURIComponent(String(c["Image"] ?? ""))}/json`);
      if (theirs === null) return null;
      // their image is gone (pruned on update) or older than ours: ours is the newer release
      return theirs === "missing" || createdMs(img["Created"]) > createdMs(theirs["Created"]) ? "other" : "same";
    }
    return createdMs(c["Created"]) < startedAt ? "other" : "same";
  }
  /** Each busy profile: since when it has been busy at every look, and whether that was said. */
  const busySince = new Map<string, { at: number; said: boolean }>();
  let saidWaiting = false;
  /**
   * No profile is busy and nobody has the controls of a running browser: the container can be replaced without cutting anything off (its tabs open again, the profiles are on the volume).
   * A step that hangs does not count for ever.
   */
  async function quietNow(): Promise<boolean> {
    let rows: ProfileRow[];
    try {
      rows = ((await exec("status", {})) as { profiles?: ProfileRow[] }).profiles ?? [];
    } catch {
      return true;
    }
    let quiet = true;
    for (const p of rows) {
      if (p.takeover && p.running) quiet = false;
      if (!p.busy) {
        busySince.delete(p.profileId);
        continue;
      }
      // not keyed on the profile's last step: the agent's other steps move that while one hangs
      const seen = busySince.get(p.profileId) ?? { at: clock(), said: false };
      busySince.set(p.profileId, seen);
      if (clock() - seen.at < (o.stuckMs ?? 10 * 60_000)) quiet = false;
      else if (!seen.said) {
        seen.said = true;
        log(`a step of ${p.profileId} is stuck: it is no longer waited for`);
      }
    }
    return quiet;
  }

  /**
   * An Engine call that fails with an error this adapter did not expect (a socket reset, a 5xx, a Docker message) is a typed, retryable `unavailable` with plain words, never a raw error that the
   * agent's call would turn into internal.unexpected (13 Nov, B6a). `gone` names the answers that mean the step's work is already done (a 404 for what is already removed, "already started").
   */
  async function engineStep<T>(what: string, f: () => Promise<T>, gone?: RegExp): Promise<T | undefined> {
    try {
      return await f();
    } catch (e) {
      if (e instanceof ToolError) throw e;
      const said = e instanceof Error ? e.message : String(e);
      if (gone?.test(said)) return undefined;
      // the Engine's own words go to the server's log, not to the agent
      log(`could not ${what}: ${said.replace(/\s+/g, " ").slice(0, 300)}`);
      throw new ToolError(
        "unavailable",
        `The Space browser could not ${what}. It will be tried again on the next call.`,
      );
    }
  }
  // remove: only "not there" and "already being removed" mean the work is done; a 409 for a container that still runs is a real failure (it would not stop)
  const GONE = /no such container|404|removal of container .* is already in progress/i;
  const EXISTS = /already in use|already exists|409|conflict/i;
  const STARTED = /already started|already running|304/i;

  /** The container exists, is of this release, and runs; made and started on first use, with browserd answering. Calls that arrive together share one check. */
  /**
   * Copy this Space's saved sign-ins from the old shared volume, when the old shared container is there: it is stopped (not removed) so no Chromium writes while the copy reads, the one-shot container runs and is
   * removed. A copy that could not finish (the container would not run, or a profile did not copy) stops the browser from starting and says so: a profile the agent used in the meantime would no longer be copied.
   */
  let migFails = 0;
  const MIG_TRIES = 3;
  let retriedThisLife = false;
  async function migrate(): Promise<void> {
    const old = o.adopt?.from ?? BROWSER_CONTAINER;
    if (!o.adopt || !o.http || name === old) return;
    if ((await o.http({ method: "GET", path: `/containers/${old}/json` }).catch(() => null))?.status !== 200) return;
    const mig = migrationName(o.adopt.space);
    log(
      "this Space's browser has a container of its own: the old shared one is stopped (not removed) while its saved sign-ins are copied",
    );
    await o.api.containerStop(old, 10).catch(() => undefined);
    await o.api.containerRemove(mig).catch(() => undefined);
    let code = -1;
    try {
      await o.api.containerCreate(mig, migrationContainerConfig(o));
      await o.api.containerStart(mig);
      const w = await o.http({ method: "POST", path: `/containers/${mig}/wait`, timeoutMs: 15 * 60_000 });
      code = Number((JSON.parse(new TextDecoder().decode(w.body)) as { StatusCode?: unknown }).StatusCode ?? -1);
    } catch (e) {
      log(
        `the move of saved sign-ins did not run: ${e instanceof Error ? e.message.replace(/\s+/g, " ").slice(0, 200) : "unknown"}`,
      );
    } finally {
      await o.api.containerRemove(mig).catch(() => undefined);
    }
    if (code === 0) {
      migFails = 0;
      return;
    }
    // a copy that cannot finish does not leave a Space without a browser for ever (one corrupt profile would stop every agent): after three tries the browser starts with the profiles that did copy; the ones that did not
    // stay on the old volume, untouched, are named in the doctor line, and are tried again (below, at the next pass of a running service and at every later start)
    migFails += 1;
    if (migFails < MIG_TRIES)
      throw new ToolError(
        "unavailable",
        "The Space browser is waiting to move this Space's saved sign-ins to its own storage (it could not finish yet: for example the disk is full). The browser starts as soon as it has, so none is lost. It will be tried again.",
      );
    log(
      `the move of saved sign-ins did not finish after ${MIG_TRIES} tries: the browser starts with the profiles that copied; the others stay on the old volume and are tried again later`,
    );
  }

  function ensureUp(): Promise<void> {
    up ??= (async () => {
      await dropIfOtherSetting();
      const running = (await engineStep("look at its container", () => o.api.containerRunning(name))) === true;
      // without raw Engine access nothing can be compared: a running container is used as it is
      if (running && (current || !o.http || Date.now() < recheckAt)) {
        if (subnet === null) await learnNetwork();
        return;
      }
      // the image first (it does not depend on the network): a server without it makes nothing
      const config = browserContainerConfig(o);
      if (!(await engineStep("look for its image", () => o.api.imageExists(config.Image)))) {
        // a server that has never run one fetches the image itself (the runner allows only this image)
        let why = "";
        // a local name (vyre/...) is never asked of a registry: Docker would look on Docker Hub, which is not Vyre's (sandbox/src/docker.ts fetchableImage)
        if (!fetchableImage(config.Image))
          throw new ToolError(
            "unavailable",
            `The Space browser image ${config.Image} is not on this server; ${NOT_FETCHED_REASON}.`,
          );
        if (o.http) {
          const byDigest = config.Image.includes("@");
          const at = config.Image.lastIndexOf(":");
          const query = byDigest
            ? { fromImage: config.Image }
            : { fromImage: config.Image.slice(0, at), tag: config.Image.slice(at + 1) };
          try {
            const r = await o.http({ method: "POST", path: "/images/create", query, timeoutMs: 15 * 60_000 });
            if (r.status !== 200) why = bodyText(r.body);
          } catch (e) {
            why = e instanceof Error ? e.message : "no answer";
          }
        }
        if (!(await engineStep("look for its image", () => o.api.imageExists(config.Image))))
          throw new ToolError(
            "unavailable",
            `The Space browser image ${config.Image} is not on this server${why ? ` and could not be fetched (${why.slice(0, 80)})` : ""}. Update the server to fetch it.`,
          );
      }
      const net = await engineStep("make its network", () => makeNetwork());
      const full = browserContainerConfig(o, net);
      const wrong = reviewComputerConfig(full);
      if (wrong.length > 0)
        throw new ToolError(
          "unavailable",
          `The Space browser's container config is outside its profile: ${wrong.join(", ")}`,
        );
      const release = await releaseOf(full, net);
      if (release === "other") {
        if (running && !(await quietNow())) {
          if (!saidWaiting)
            log(
              "the container is of an earlier release; it is replaced as soon as no agent is using its browser and nobody has the controls",
            );
          saidWaiting = true;
          recheckAt = Date.now() + (o.recheckMs ?? 30_000);
          if (subnet === null) await learnNetwork();
          return;
        }
        log(
          "replacing the container of an earlier release with this release's (the profiles and their sign-ins stay on the volume)",
        );
        // a stop that fails is not hidden for ever: the remove below then fails for a container that still runs, and the call says so
        await o.api.containerStop(name, 10).catch((e: unknown) => {
          log(
            `could not stop the container of the earlier release: ${e instanceof Error ? e.message.replace(/\s+/g, " ").slice(0, 300) : "unknown"}`,
          );
        });
        // already gone, or already being removed, is what the step wanted
        await engineStep("remove the container of the earlier release", () => o.api.containerRemove(name), GONE);
      } else if (release === "same" && running) {
        current = true;
        return;
      }
      // unknown: the running container is used as it is and looked at again later, never replaced on an error
      else if (release === null && running && o.http) {
        recheckAt = Date.now() + (o.recheckMs ?? 30_000);
        if (subnet === null) await learnNetwork();
        return;
      }
      await engineStep("move its saved sign-ins", () => migrate());
      await engineStep("make its container", () => o.api.containerCreate(name, full), EXISTS);
      try {
        await o.api.containerStart(name);
      } catch (e) {
        const said = e instanceof Error ? e.message : String(e);
        if (STARTED.test(said)) {
          /* already running */
        } else if (/network .* not found|no such network/i.test(said)) {
          // the network the stopped container was made on is gone (a `docker network prune` removes one nothing runs on): the container is made again on the network just made; its volume, with every profile, stays
          log(
            "the container's network was removed while it was stopped: the container is made again on a new one (its profiles stay)",
          );
          await engineStep("remove its container", () => o.api.containerRemove(name), GONE);
          await engineStep("make its container", () => o.api.containerCreate(name, full), EXISTS);
          await engineStep("start its container", () => o.api.containerStart(name), STARTED);
        } else {
          log(`could not start its container: ${said.replace(/\s+/g, " ").slice(0, 300)}`);
          throw new ToolError(
            "unavailable",
            "The Space browser could not start its container. It will be tried again on the next call.",
          );
        }
      }
      // a new container is a new browserd: it holds no key and may be of a release that has the open line
      chan = null;
      restUntil = 0;
      failsInARow = 0;
      const deadline = Date.now() + (o.startTimeoutMs ?? 30_000);
      // browserd answers a moment after the container starts: ask again soon and a little less often each time (a flat 400 ms wait added up to 0.4 s to every cold open)
      let wait = 25;
      for (;;) {
        try {
          await exec("status", {});
          // current only when the container that answers is of this release: read back from what it was made from, not from which calls returned (a create that said "already exists" may have left the old one)
          const now = await releaseOf(full, net);
          if (now === "other" && release === "other")
            throw new ToolError(
              "unavailable",
              "The Space browser could not replace its container of the earlier release. It will be tried again on the next call.",
            );
          current = now === "same";
          if (now === "other") recheckAt = Date.now() + (o.recheckMs ?? 30_000);
          return;
        } catch (e) {
          if (e instanceof ToolError && /could not replace its container/.test(e.message)) throw e;
          if (Date.now() >= deadline)
            throw new ToolError(
              "unavailable",
              `The Space browser did not answer in time: ${e instanceof Error ? e.message.slice(0, 160) : "unknown"}`,
            );
          await sleep(wait);
          wait = Math.min(wait * 2, 200);
        }
      }
    })().finally(() => {
      up = null;
    });
    return up;
  }

  // a request that certainly never reached browserd (ctl says "not up yet": no connection was made)
  const starting = (e: unknown): boolean =>
    e instanceof ToolError && e.code === "unavailable" && /^browserd is not up yet/.test(e.message);
  // ---- the open line ----
  const chanOpt: ChannelOptions | null = o.channel === true ? {} : o.channel ? o.channel : null;
  const post = chanOpt?.post ?? httpChannelPost(chanOpt?.connectMs);
  const clock = chanOpt?.now ?? Date.now;
  const rest = (ms?: number): void => {
    failsInARow += 1;
    chan = null;
    restUntil = clock() + (ms ?? Math.min((chanOpt?.restMs ?? 60_000) * 2 ** (failsInARow - 1), 10 * 60_000));
  };
  /** Ask `ctl channel` for a key and the address. Calls that arrive together share one asking. Null: use `ctl` for now. */
  function openChannel(): Promise<{ url: string; key: string } | null> {
    opening ??= (async () => {
      let r: BrowserAnswer;
      try {
        r = await exec("channel", {});
      } catch (e) {
        // browserd is still starting: the call's own wait (below) handles it, and the channel is asked for again at the next call
        if (starting(e)) return null;
        // a browserd of an earlier release has no such action: it is asked again only much later (the container is replaced by this release's at its first quiet moment)
        rest(10 * 60_000);
        return null;
      }
      if (typeof r["key"] !== "string" || r["key"].length < 32 || !channelAddressOk(r["address"], r["port"], subnet)) {
        rest(10 * 60_000);
        return null;
      }
      chan = { url: `http://${String(r["address"])}:${Number(r["port"])}/control`, key: r["key"] };
      return chan;
    })().finally(() => {
      opening = null;
    });
    return opening;
  }
  let lastKeep = 0;
  const KEEP_MS = 4 * 60_000;
  const VIA_CTL = Symbol("via ctl");
  /** The call over the open line, or VIA_CTL when it was certainly not done there and `ctl` should carry it. */
  async function viaChannel(action: string, body: Record<string, unknown>): Promise<BrowserAnswer | typeof VIA_CTL> {
    if (!chanOpt || clock() < restUntil) return VIA_CTL;
    if (JSON.stringify(body).length > MAX_ARG)
      throw new ToolError("bad_input", "That call is too large to send to the browser.");
    // a tool's own time limit, and a little more for the answer to come back; browserd holds no call longer than 130 seconds
    const timeoutMs = Math.min(Math.max(Number(body["timeoutMs"] ?? 60_000) || 60_000, 1000), 130_000) + 15_000;
    for (let attempt = 0; attempt < 2; attempt++) {
      const c = chan ?? (await openChannel());
      if (!c) return VIA_CTL;
      let r: { status: number; body: Record<string, unknown> };
      try {
        r = await post({ url: c.url, key: c.key, body: { action, args: body }, timeoutMs });
      } catch (e) {
        if (e instanceof NotSent) {
          rest();
          return VIA_CTL;
        }
        // the connection was made and the answer never came: it may have been done, so it is the caller's error and is never sent again (as `ctl` says when browserd stops under a request)
        chan = null;
        throw new ToolError(
          "unavailable",
          `browserd stopped while it worked on the request: ${e instanceof Error ? e.message.slice(0, 160) : "no answer"}`,
        );
      }
      // browserd started again and holds no key: the call was not done; ask for a new key and send it once more
      if (r.status === 401) {
        chan = null;
        continue;
      }
      // refused at the door (not done): this browserd does not take the line; `ctl` carries the call
      if (r.status === 403 || r.status === 404 || r.status === 405) {
        rest();
        return VIA_CTL;
      }
      failsInARow = 0;
      if (r.status === 200 && r.body["ok"] === true) {
        const result = r.body["result"];
        if (result === undefined || result === null) return {};
        if (typeof result !== "object" || Array.isArray(result))
          throw new ToolError("unavailable", "The Space browser answered with something that is not an object.");
        return result as BrowserAnswer;
      }
      throw toolErrorOf(JSON.stringify(r.body), 1);
    }
    rest();
    return VIA_CTL;
  }

  // a container that runs is not always one whose browserd answers: just after it (re)started the control socket is not there yet, and the call waits for it instead of failing. Only a request that
  // certainly never reached browserd is asked again (ctl says "not up yet": no connection was made); one that was sent and then lost is an error to the caller, never a silent repeat (a click, a send).
  const call = async (action: string, body: Record<string, unknown>): Promise<BrowserAnswer> => {
    await ensureUp();
    const over = await viaChannel(action, body);
    if (over !== VIA_CTL) return over;
    try {
      return await exec(action, body);
    } catch (e) {
      if (!starting(e)) throw e;
      const deadline = Date.now() + (o.startTimeoutMs ?? 30_000);
      let wait = 25;
      for (;;) {
        await sleep(wait);
        wait = Math.min(wait * 2, 200);
        try {
          await exec("status", {});
          break;
        } catch (e2) {
          if (!starting(e2) || Date.now() >= deadline) throw e2;
        }
      }
      return exec(action, body);
    }
  };
  // a daemon that starts while the service already runs knows its network before any page can ask it something
  void learnNetwork();

  return {
    available: () => o.api.ping().catch(() => false),
    async tool(a: BrowserToolCall) {
      let args = a.args;
      // a file for a page goes ahead in pieces: one call to browserd has a size limit
      if (a.tool === "chrome_upload") {
        const { data, ...rest } = args;
        const upload = mintId("upl");
        for (let at = 0; at < String(data).length || at === 0; at += PIECE)
          await call("uploadPut", { profileId: a.profileId, upload, data: String(data).slice(at, at + PIECE) });
        args = { ...rest, upload };
      }
      return call("tool", {
        profileId: a.profileId,
        tool: a.tool,
        args,
        timeoutMs: a.timeoutMs,
        ...(a.by ? { by: a.by } : {}),
        ...(a.fill ? { fillUrl: a.fill.url, fillToken: a.fill.token } : {}),
        ...(a.thread ? { threadId: a.thread } : {}),
        ...(a.space ? { spaceId: a.space } : {}),
        ...(a.hold !== undefined ? { hold: a.hold } : {}),
        ...(a.refsFrom ? { refsFrom: a.refsFrom } : {}),
        ...(a.seenFrom !== undefined ? { seenFrom: a.seenFrom } : {}),
        ...(a.agent ? { agentName: a.agent.name, ...(a.agent.faceSvg ? { faceSvg: a.agent.faceSvg } : {}) } : {}),
      });
    },
    async pageTool(a) {
      let opening: { upload: string; entry: string } | undefined;
      if (a.files !== undefined && a.entry !== undefined) {
        const upload = crypto.randomUUID();
        for (const [name, data] of Object.entries(a.files))
          for (let at = 0; at === 0 || at < data.length; at += PIECE)
            await call("pagePut", { key: a.key, upload, name, data: data.slice(at, at + PIECE) });
        opening = { upload, entry: a.entry };
      }
      return call("page", { key: a.key, tool: a.tool, args: a.args, timeoutMs: a.timeoutMs, ...opening });
    },
    async pageEnd(key) {
      await call("pageEnd", { key });
    },
    async pointer(profileId) {
      const r = await call("pointer", { profileId });
      return r["asleep"] === true
        ? { asleep: true as const }
        : { pointer: (r["pointer"] ?? null) as BrowserPointer | null };
    },
    async warm(a) {
      await call("warm", {
        profileId: a.profileId,
        ...(a.space ? { spaceId: a.space } : {}),
        ...(a.agentName ? { agentName: a.agentName } : {}),
      });
    },
    async cdpTicket(a) {
      const r = (await call("cdp_ticket", { profileId: a.profileId, wsBase: a.wsBase })) as {
        ticket?: unknown;
        address?: unknown;
        port?: unknown;
      };
      if (
        typeof r.ticket !== "string" ||
        r.ticket.length < 16 ||
        typeof r.address !== "string" ||
        r.address.length === 0 ||
        r.address.length > 255 ||
        typeof r.port !== "number" ||
        !Number.isInteger(r.port) ||
        r.port < 1 ||
        r.port > 65535
      )
        throw new ToolError("unavailable", "The Space browser did not hand out a DevTools doorway.");
      return { ticket: r.ticket, address: r.address, port: r.port };
    },
    async keepAlive() {
      // only a container that already runs is asked (this never starts one), and not more than every few minutes: it is what tells browserd its daemon is still here
      if (clock() - lastKeep < KEEP_MS) return;
      if (!(await o.api.containerRunning(name))) return;
      lastKeep = clock();
      const st = await exec("status", {});
      // profiles the move could not copy are tried again once per daemon life, beside the running service (a profile already in its own volume is never overwritten)
      const ad = st["adopt"] as { failed?: unknown[] } | undefined;
      if (!retriedThisLife && o.adopt && (ad?.failed?.length ?? 0) > 0) {
        retriedThisLife = true;
        await migrate().catch(() => undefined);
      }
    },
    async markSpace(space, profileIds) {
      // not up: -1, asked again at the next pass
      if (!(await o.api.containerRunning(name))) return -1;
      const r = (await call("mark_space", { spaceId: space, profileIds: [...profileIds] })) as { marked?: unknown };
      return typeof r.marked === "number" ? r.marked : 0;
    },
    async closeOther(space, quietMs) {
      if (!(await o.api.containerRunning(name))) return null;
      const r = (await call("close_other", { spaceId: space, quietMs })) as { closed?: unknown };
      return typeof r.closed === "string" ? r.closed : null;
    },
    async downloads(profileId) {
      if (!(await o.api.containerRunning(name))) return [];
      const r = (await exec("downloads", { profileId })) as {
        downloads?: Array<{ name: string; size: number; at: number }>;
      };
      return Array.isArray(r.downloads) ? r.downloads : [];
    },
    async downloadRead(profileId, file) {
      const r = (await call("download_read", { profileId, name: file })) as { base64?: string };
      if (typeof r.base64 !== "string") throw new ToolError("unavailable", "The Space browser gave no file.");
      return decode64(r.base64);
    },
    async downloadAck(profileId, file) {
      await call("download_ack", { profileId, name: file });
    },
    async downloadKeep(profileId, file) {
      await call("download_keep", { profileId, name: file });
    },
    async takeover(a) {
      const r = (await call("takeover", {
        profileId: a.profileId,
        personId: a.personId,
        ...(a.space ? { spaceId: a.space } : {}),
      })) as { reopened?: unknown };
      return { reopened: r?.reopened === true };
    },
    async giveBack(profileId, g) {
      await call("give_back", { profileId, ...(g?.before !== undefined ? { before: g.before } : {}) });
    },
    async screenshot(profileId) {
      const s = (await call("screenshot", { profileId })) as { png: string; width: number; height: number };
      return { bytes: decode64(s.png), width: Number(s.width), height: Number(s.height) };
    },
    async tabs(profileId) {
      // never starts or remakes the container: a stopped one lists nothing
      if (!(await o.api.containerRunning(name))) return [];
      const r = await exec("tabs", { profileId });
      return Array.isArray(r["tabs"]) ? (r["tabs"] as BrowserTab[]) : [];
    },
    async preview(profileId) {
      const s = (await call("screenshot", { profileId, quiet: true })) as {
        png?: string;
        width?: number;
        height?: number;
        asleep?: boolean;
      };
      if (s.asleep === true || typeof s.png !== "string") return { asleep: true as const };
      return { bytes: decode64(s.png), width: Number(s.width), height: Number(s.height) };
    },
    async stream(a) {
      const s = (await call("stream", { profileId: a.profileId, ...(a.personId ? { personId: a.personId } : {}) })) as {
        url?: string;
        ws?: string;
        width?: number;
        height?: number;
      };
      return {
        transport: "mjpeg",
        url: s.url ?? "",
        ...(typeof s.ws === "string" ? { ws: s.ws } : {}),
        ...(typeof s.width === "number" && typeof s.height === "number" ? { width: s.width, height: s.height } : {}),
      };
    },
    async sessions(profileId) {
      const r = (await call("sessions", { profileId })) as {
        sessions?: Array<{ site: string; since: number; lastSeen: number }>;
      };
      return Array.isArray(r.sessions) ? r.sessions : [];
    },
    async signOut(profileId, site) {
      return ((await call("sign_out", { profileId, site })) as { ok?: boolean }).ok === true;
    },
    // browserd refuses (and the move is tried again) while a step is in flight or a person has the controls, and starts no browser for the profile until the data is in
    async importChrome(profileId, tar) {
      await call("reset_chrome", { profileId });
      try {
        await o.api.putArchive(name, `/data/profiles/${profileId}`, tar);
      } finally {
        await exec("import_done", { profileId }).catch(() => undefined);
      }
      return { bytes: tar.length };
    },
    fitDoor: () => {
      behindDoor = undefined;
      return dropIfOtherSetting();
    },
    async stop(profileId) {
      if (await o.api.containerRunning(name)) await exec("stop", { profileId });
    },
    // the agent is gone: its sign-ins go too, so a service that is not running is started to remove the folder (it starts no browser)
    async forget(profileId) {
      // a host whose Space browser never ran has no volume: there is nothing to remove, and no container is made or image fetched for it
      if (!(await o.api.containerRunning(name)) && o.http) {
        const v = await o.http({ method: "GET", path: `/volumes/${name}-data` }).catch(() => null);
        if (v?.status === 404) return;
      }
      await call("forget", { profileId });
    },
    subnets: () => (subnet ? [subnet] : []),
    async profileUsed(profileId) {
      // a running service reads its own folder (no browser starts for it); a stopped one is read through the Engine's file view of the container; none at all, with no volume, has no profiles
      if (await o.api.containerRunning(name))
        return ((await exec("profile_used", { profileId })) as { used?: boolean }).used === true;
      if (!o.http)
        throw new ToolError(
          "unavailable",
          "The Space browser is not running here, so whether this profile holds sign-ins cannot be told now.",
        );
      const stat = async (p: string): Promise<boolean | null> => {
        const r = await o.http!({ method: "HEAD", path: `/containers/${name}/archive`, query: { path: p } }).catch(
          () => null,
        );
        return r?.status === 200 ? true : r?.status === 404 ? false : null;
      };
      const base = `${BROWSER_DATA_GUEST}/profiles/${profileId}`;
      const a = await stat(`${base}/chrome/Default`);
      if (a === true) return true;
      const b = await stat(`${base}/sessions.json`);
      if (b === true) return true;
      if (a === false && b === false) {
        // a 404 is also what a missing container answers: then the volume decides
        const c = await o.http({ method: "GET", path: `/containers/${name}/json` }).catch(() => null);
        if (c?.status === 200) return false;
        const v = await o.http({ method: "GET", path: `/volumes/${name}-data` }).catch(() => null);
        if (v?.status === 404) return false;
      }
      throw new ToolError(
        "unavailable",
        "Whether this agent's Space browser profile holds sign-ins cannot be told now; try again later.",
      );
    },
    async profiles() {
      if (!(await o.api.containerRunning(name)))
        return {
          profiles: [],
          maxRunning: o.maxRunning ?? browserSlots(browserContainerConfig(o).HostConfig.Memory / 1048576),
        };
      const s = (await call("status", {})) as { profiles?: ProfileRow[]; maxRunning?: number };
      return {
        profiles: Array.isArray(s.profiles) ? s.profiles : [],
        maxRunning: Number(s.maxRunning ?? o.maxRunning ?? 0),
      };
    },
    async health() {
      try {
        if (!(await o.api.ping())) return { ok: false, detail: "The container runtime did not answer." };
        if (!(await o.api.containerRunning(name)))
          return { ok: true, detail: "The Space browser is not running; it starts with the first browser tool." };
        const st = await exec("status", {});
        // the move of saved sign-ins from the old shared browser (browserd adopt.ts): what could not be copied or shown to be this Space's is said, and stays on the old volume
        const ad = st["adopt"] as { unproven?: unknown[]; failed?: unknown[] } | undefined;
        const ids = [...(ad?.unproven ?? []), ...(ad?.failed ?? []).map((f) => (f as { id?: unknown }).id)].map(String);
        const left = ids.length;
        if (left > 0)
          return {
            ok: true,
            detail: `${left} saved browser sign-in profile${left === 1 ? "" : "s"} from the old shared browser ${left === 1 ? "was" : "were"} not copied to this Space (not provably this Space's, or the copy failed and will be tried again at the next start). ${left === 1 ? "It stays" : "They stay"} on the old volume, untouched. Agents: ${ids.slice(0, 5).join(", ")}${ids.length > 5 ? " and more" : ""}.`,
          };
        return { ok: true };
      } catch (e) {
        return { ok: false, detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" };
      }
    },
  };
}
