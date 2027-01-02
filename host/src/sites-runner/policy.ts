// What the sites runner lets through to Docker (owner, 3 Nov: Vyre never holds the full Docker socket). Every request from vyred is judged here before the runner forwards it; anything
// not named below is refused. Allowed: build an image tagged vyre-site/<site>:<deployment>; fetch the two database images; make a site's own network vyre-site-<site> and join to it only
// that site's containers and the ingress (the vyred and Caddy service, labelled vyre.ingress); create a container that carries vyre.site=<site>, sits on its site's network only, runs with
// every capability dropped, no new privileges, a CPU, memory and process cap, rotated logs, and no host path, device, port or namespace; start, stop, read, remove and log only containers
// that carry vyre.site; exec only into those, as their own user; remove only vyre-site images, volumes and networks. So one site cannot reach another site or its database.
import {
  COMPUTER_NAME,
  COMPUTER_NET,
  HELPER_NAME_RE,
  PROFILE_VOLUME,
  SBMIG_NAME_RE,
  isSbrowserName,
  isSbrowserNet,
  isSbrowserVolume,
  SBROWSER_VOLUME,
  archiveOk,
  isComputerImage,
  isSbrowserImage,
} from "./computers-policy.ts";
import { CONV_NAME, isConverterImage } from "./converter-policy.ts";
import {
  WS_INIT_NAME,
  WS_NAME,
  WS_NET,
  WS_SHARED_NET,
  WS_PROJECT_VOLUME,
  WS_VOLUME,
  isWorkspaceImage,
  workspaceListOk,
} from "./workspaces-policy.ts";

/** A site's own network: its app, its Postgres and Redis, and the ingress. */
export const networkOf = (siteId: string): string => `vyre-site-${siteId.replace(/^sit_/, "").slice(-16)}`;
const NET_NAME = /^vyre-site-[a-z0-9]{1,16}$/;
export const SITE_ID = /^sit_[a-z0-9]{1,64}$/;
export const ADDON_IMAGES: Readonly<Record<string, string>> = {
  postgres: "postgres:16-alpine",
  redis: "redis:7-alpine",
};
export const MAX = {
  nanoCpus: 4e9,
  memory: 8 * 1024 ** 3,
  pids: 1024,
  buildMemory: 4 * 1024 ** 3,
  buildCpuQuota: 400_000,
};
export const LOGS = { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } };

export type Verdict =
  | {
      ok: true;
      kind: "plain" | "body" | "build" | "exec-create" | "exec-use";
      path?: string;
      body?: unknown;
      container?: string;
    }
  | { ok: false; status: number; why: string };

export interface Request {
  method: string;
  path: string;
  query: URLSearchParams;
}

const no = (why: string, status = 403): Verdict => ({ ok: false, status, why });
const hexOf = (siteId: string): string => siteId.replace(/^sit_/, "");
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The path without the API version Docker clients put in front (/v1.47/...). */
export function bare(path: string): string {
  return path.replace(/^\/v\d+\.\d+(?=\/)/, "");
}

/** A query a build may carry, with the caps written in; null when it asks for anything else. */
export function buildQuery(q: URLSearchParams): { query: URLSearchParams; siteId: string } | { why: string } {
  const allowed = new Set([
    "t",
    "dockerfile",
    "rm",
    "forcerm",
    "buildargs",
    "labels",
    "memory",
    "memswap",
    "cpuperiod",
    "cpuquota",
    "pull",
    "nocache",
    "q",
  ]);
  for (const k of q.keys()) if (!allowed.has(k)) return { why: `a build may not set ${k}` };
  let labels: Record<string, unknown>;
  try {
    labels = JSON.parse(q.get("labels") ?? "{}") as Record<string, unknown>;
  } catch {
    return { why: "the build labels are not JSON" };
  }
  const siteId = String(labels["vyre.site"] ?? "");
  if (!SITE_ID.test(siteId)) return { why: "a build must carry vyre.site=<site>" };
  const tag = q.get("t") ?? "";
  if (!new RegExp(`^vyre-site/${hexOf(siteId)}:[a-z0-9]{1,64}$`).test(tag))
    return { why: "a build is tagged vyre-site/<its site>:<deployment>" };
  const out = new URLSearchParams(q);
  const mem = Math.min(Number(q.get("memory")) || MAX.buildMemory, MAX.buildMemory);
  out.set("memory", String(mem));
  out.set("memswap", String(mem * 2));
  out.set("cpuperiod", "100000");
  out.set("cpuquota", String(Math.min(Number(q.get("cpuquota")) || MAX.buildCpuQuota, MAX.buildCpuQuota)));
  return { query: out, siteId };
}

const HOST_KEYS = new Set([
  "NetworkMode",
  "RestartPolicy",
  "LogConfig",
  "NanoCpus",
  "Memory",
  "MemorySwap",
  "PidsLimit",
  "SecurityOpt",
  "Init",
  "CapDrop",
  "CapAdd",
  "Tmpfs",
  "Binds",
  "StorageOpt",
  "ReadonlyRootfs",
]);
const TOP_KEYS = new Set([
  "Image",
  "Env",
  "Cmd",
  "ExposedPorts",
  "Labels",
  "HostConfig",
  "NetworkingConfig",
  "User",
  "WorkingDir",
  "Hostname",
]);

/** A container create body: the site's own, on its network, inside the caps. Returns the body with the log rotation and the drop of every capability written in. */
export function containerBody(name: string, body: unknown): { body: Record<string, unknown> } | { why: string } {
  if (!isObj(body)) return { why: "the container config is not an object" };
  for (const k of Object.keys(body))
    if (!TOP_KEYS.has(k) && body[k] !== undefined && body[k] !== null)
      return { why: `a site container may not set ${k}` };
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  const siteId = String(labels["vyre.site"] ?? "");
  if (!SITE_ID.test(siteId)) return { why: "a container must carry vyre.site=<site>" };
  const hex = hexOf(siteId);
  const kind = String(labels["vyre.kind"] ?? "");
  if (!["app", "postgres", "redis"].includes(kind)) return { why: "a site container is an app, postgres or redis" };
  if ("vyre.ingress" in labels) return { why: "a site container cannot be the ingress" };
  if (!name.startsWith(`vyre-site-${hex.slice(-12)}-`))
    return { why: "a site container is named vyre-site-<its site>-..." };
  const image = String(body["Image"] ?? "");
  if (kind === "app" ? !image.startsWith(`vyre-site/${hex}:`) : image !== ADDON_IMAGES[kind])
    return { why: kind === "app" ? "an app runs its own site's image" : `${kind} runs ${ADDON_IMAGES[kind]}` };
  const h = isObj(body["HostConfig"]) ? body["HostConfig"] : null;
  if (!h) return { why: "a site container needs its limits" };
  if (h["Privileged"] === true) return { why: "privileged containers are refused" };
  for (const k of Object.keys(h))
    if (
      !HOST_KEYS.has(k) &&
      h[k] !== undefined &&
      h[k] !== null &&
      h[k] !== false &&
      !(Array.isArray(h[k]) && (h[k] as unknown[]).length === 0) &&
      !(isObj(h[k]) && Object.keys(h[k] as object).length === 0)
    )
      return { why: `a site container may not set ${k}` };
  if (h["NetworkMode"] !== networkOf(siteId)) return { why: "a site container is on its own site's network only" };
  const nano = Number(h["NanoCpus"]),
    mem = Number(h["Memory"]),
    pids = Number(h["PidsLimit"]);
  if (!(nano > 0 && nano <= MAX.nanoCpus)) return { why: "a site container needs a CPU cap of at most 4 CPUs" };
  if (!(mem > 0 && mem <= MAX.memory) || Number(h["MemorySwap"]) !== mem)
    return { why: "a site container needs a memory cap of at most 8 GB and no swap" };
  if (!(pids > 0 && pids <= MAX.pids)) return { why: "a site container needs a process cap of at most 1024" };
  const caps = Array.isArray(h["CapAdd"]) ? (h["CapAdd"] as unknown[]) : [];
  if (caps.some((c) => c !== "NET_BIND_SERVICE"))
    return { why: "a site container gets no capability but binding low ports" };
  const sec = Array.isArray(h["SecurityOpt"]) ? (h["SecurityOpt"] as unknown[]) : [];
  if (sec.some((o) => o !== "no-new-privileges" && o !== "no-new-privileges:true"))
    return { why: "a site container takes no security option but no-new-privileges" };
  const binds = Array.isArray(h["Binds"]) ? (h["Binds"] as unknown[]) : [];
  for (const b of binds) {
    const m = typeof b === "string" ? /^([^/:][^:]*):(\/[^:]+)(:rw)?$/.exec(b) : null;
    if (!m || m[1] !== `vyre-site-${hex.slice(-12)}-${kind}-data` || kind === "app")
      return { why: "host folders are refused: a site container mounts only its own data volume" };
  }
  const tmpfs = isObj(h["Tmpfs"]) ? h["Tmpfs"] : {};
  if (Object.keys(tmpfs).some((k) => k !== "/tmp")) return { why: "only /tmp may be a tmpfs" };
  const rp = isObj(h["RestartPolicy"]) ? String(h["RestartPolicy"]["Name"] ?? "") : "";
  if (rp !== "" && !["unless-stopped", "no", "on-failure"].includes(rp))
    return { why: "that restart policy is refused" };
  const net =
    isObj(body["NetworkingConfig"]) && isObj(body["NetworkingConfig"]["EndpointsConfig"])
      ? Object.keys(body["NetworkingConfig"]["EndpointsConfig"])
      : [];
  if (net.some((n) => n !== networkOf(siteId))) return { why: "a site container joins its own site's network only" };
  return {
    body: {
      ...body,
      HostConfig: { ...h, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], LogConfig: LOGS, Privileged: false },
    },
  };
}

/**
 * Where site networks take their addresses (12 Nov): each site has one /28 of 10.213.0.0/16 (4096 sites), named in its create, so sites do not use Docker's default address pools, which hold
 * about 31 networks for everything on the host. modules/sites/handlers/runner.ts picks them from the same range.
 */
export const SITE_RANGE = "10.213.0.0/16";
export const SITE_PREFIX = 28;
/** Is this exactly one /28 of the site range, on its boundary? */
export function siteSubnetOk(s: unknown): boolean {
  const m = typeof s === "string" ? /^10\.213\.(\d{1,3})\.(\d{1,3})\/28$/.exec(s) : null;
  if (!m) return false;
  const c = Number(m[1]),
    d = Number(m[2]);
  return c <= 255 && d <= 255 && d % 16 === 0;
}

/** A site's network: a bridge with its label and one /28 of the site range, nothing else (no host access, no other range, no gateway or address choices, no driver options). */
export function networkBody(body: unknown): { body: Record<string, unknown> } | { why: string } {
  if (!isObj(body)) return { why: "the network config is not an object" };
  for (const k of Object.keys(body))
    if (!["Name", "Driver", "Labels", "CheckDuplicate", "IPAM"].includes(k))
      return { why: `a site network may not set ${k}` };
  const ipam = body["IPAM"];
  if (
    !isObj(ipam) ||
    Object.keys(ipam).some((k) => k !== "Config") ||
    !Array.isArray(ipam["Config"]) ||
    ipam["Config"].length !== 1
  )
    return { why: `a site network names exactly one /${SITE_PREFIX} of ${SITE_RANGE}` };
  const cfg = ipam["Config"][0] as unknown;
  if (!isObj(cfg) || Object.keys(cfg).some((k) => k !== "Subnet") || !siteSubnetOk(cfg["Subnet"]))
    return {
      why: `a site network names exactly one /${SITE_PREFIX} of ${SITE_RANGE}, with no gateway or address range of its own`,
    };
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  const siteId = String(labels["vyre.site"] ?? "");
  if (!SITE_ID.test(siteId)) return { why: "a site network carries vyre.site=<site>" };
  if (body["Name"] !== networkOf(siteId)) return { why: "a site network is named vyre-site-<its site>" };
  if (body["Driver"] !== undefined && body["Driver"] !== "bridge") return { why: "a site network is a bridge" };
  return {
    body: {
      Name: body["Name"],
      Driver: "bridge",
      CheckDuplicate: true,
      Labels: { "vyre.site": siteId },
      IPAM: { Config: [{ Subnet: cfg["Subnet"] as string }] },
    },
  };
}

/** An exec into a site container: a command, its env, its output; never another user, privileged or a TTY. */
export function execBody(body: unknown): { body: Record<string, unknown> } | { why: string } {
  if (!isObj(body)) return { why: "the exec config is not an object" };
  for (const k of Object.keys(body))
    if (!["Cmd", "Env", "AttachStdout", "AttachStderr", "AttachStdin", "WorkingDir", "Tty"].includes(k))
      return { why: `an exec may not set ${k}` };
  if (body["Tty"] === true) return { why: "an exec may not set Tty" };
  if (!Array.isArray(body["Cmd"]) || !(body["Cmd"] as unknown[]).every((c) => typeof c === "string"))
    return { why: "an exec runs a list of words" };
  return { body: { ...body, Privileged: false, Tty: false } };
}

/** An image name Docker would look for on Docker Hub under `vyre/`: never fetched (see the pull rule in judge). */
export const LOCAL_ONLY = /^((index\.)?docker\.io\/)?vyre\//;
/** The first look at a request: what kind it is, or why it is refused. Requests on a container are checked again once its labels are read (siteContainer). */
export function judge(
  r: Request,
):
  | Verdict
  | { ok: true; kind: "container"; id: string; action: string }
  | { ok: true; kind: "exec-start" | "exec-inspect"; id: string }
  | { ok: true; kind: "network-create" }
  | { ok: true; kind: "volume-create" }
  | { ok: true; kind: "network-connect"; network: string }
  | { ok: true; kind: "network-subnets" }
  | { ok: true; kind: "network-disconnect"; network: string } {
  const p = bare(r.path);
  const m = r.method.toUpperCase();
  if ((m === "GET" || m === "HEAD") && (p === "/_ping" || p === "/version")) return { ok: true, kind: "plain" };
  if (m === "POST" && p === "/build") return { ok: true, kind: "build" };
  if (m === "POST" && p === "/images/create") {
    const from = r.query.get("fromImage") ?? "";
    // a digest pull names the whole reference in fromImage and sets no tag; any other pull is repo and tag
    const ref = from.includes("@")
      ? r.query.has("tag")
        ? `${from}:${r.query.get("tag")}`
        : from
      : `${from}:${r.query.get("tag") ?? "latest"}`;
    for (const k of r.query.keys()) if (k !== "fromImage" && k !== "tag") return no(`a pull may not set ${k}`);
    // Vyre's own images come from ghcr.io/vyre-ai only. The local names vyre/agent-computer, vyre/space-browser and vyre/agent-workspace may run when they are already here, and are never
    // fetched: with no registry host Docker would ask Docker Hub, where the vyre namespace is not Vyre's (sandbox/src/docker.ts fetchableImage is the same rule; policy.fetch.test.ts holds them together).
    if (LOCAL_ONLY.test(ref))
      return no("a local image name (vyre/...) is never fetched; this release's images come from ghcr.io/vyre-ai");
    return Object.values(ADDON_IMAGES).includes(ref) ||
      isComputerImage(ref) ||
      isWorkspaceImage(ref) ||
      isSbrowserImage(ref) ||
      isConverterImage(ref)
      ? { ok: true, kind: "plain" }
      : no(
          `only ${Object.values(ADDON_IMAGES).join(" and ")} and the agent computer, workspace, Space browser and Word converter images may be fetched`,
        );
  }
  const img = /^\/images\/(.+?)(\/json)?$/.exec(p);
  if (img) {
    const name = decodeURIComponent(img[1] as string);
    const site = /^vyre-site\/[a-z0-9]{1,64}:[a-z0-9]{1,64}$/.test(name);
    // a container's image is named by its id (sha256:<64 hex>): the Space browser reads it to tell whether its container is of an older release. Reading what an id is changes nothing and names no secret; the id of an image is no way to run it.
    const byId = /^sha256:[0-9a-f]{64}$/.test(name);
    if (
      m === "GET" &&
      img[2] &&
      (site ||
        byId ||
        Object.values(ADDON_IMAGES).includes(name) ||
        isComputerImage(name) ||
        isWorkspaceImage(name) ||
        isSbrowserImage(name) ||
        isConverterImage(name))
    )
      return { ok: true, kind: "plain" };
    if (m === "DELETE" && !img[2] && site) return { ok: true, kind: "plain" };
    return no("only a site's own images may be read or removed");
  }
  if (m === "POST" && p === "/containers/create") {
    const name = r.query.get("name") ?? "";
    for (const k of r.query.keys()) if (k !== "name") return no(`a create may not set ${k}`);
    return /^vyre-site-[a-z0-9-]{1,100}$/.test(name) ||
      COMPUTER_NAME.test(name) ||
      HELPER_NAME_RE.test(name) ||
      WS_NAME.test(name) ||
      WS_INIT_NAME.test(name) ||
      CONV_NAME.test(name) ||
      isSbrowserName(name) ||
      SBMIG_NAME_RE.test(name)
      ? { ok: true, kind: "body", path: name }
      : no(
          "a site container is named vyre-site-..., a computer's vyre-comp-..., a workspace's vyre-ws-... and a converter's vyre-conv-<16 hex>",
        );
  }
  if (m === "GET" && p === "/containers/json")
    return workspaceListOk(r.query) ? { ok: true, kind: "plain" } : no("only the list of agent workspaces may be read");
  const c = /^\/containers\/([A-Za-z0-9_.-]{1,128})(?:\/(json|logs|stats|start|stop|restart|archive|exec|wait))?$/.exec(
    p,
  );
  if (c) {
    const action = c[2] ?? (m === "DELETE" ? "remove" : "");
    // the first look is for the methods; which of them a container may be asked is decided once its labels say whether it is a site's or a computer's (siteAllows, computerAllows)
    const ok =
      (action === "json" && m === "GET") ||
      (action === "logs" && m === "GET") ||
      (action === "stats" && m === "GET") ||
      (["start", "stop", "restart", "wait"].includes(action) && m === "POST") ||
      (action === "remove" && m === "DELETE") ||
      (action === "archive" && ["PUT", "GET", "HEAD"].includes(m)) ||
      (action === "exec" && m === "POST");
    if (!ok) return no("that is not something a container of Vyre's may be asked");
    if (action === "logs")
      for (const k of r.query.keys())
        if (!["stdout", "stderr", "tail", "timestamps", "since"].includes(k)) return no(`logs may not set ${k}`);
    // one reading of CPU and memory: never a stream, so a request cannot hold a connection open
    if (action === "stats") {
      if (r.query.get("stream") !== "false") return no("stats are read once: stream=false");
      for (const k of r.query.keys()) if (k !== "stream") return no(`stats may not set ${k}`);
    }
    return { ok: true, kind: "container", id: c[1] as string, action };
  }
  const e = /^\/exec\/([a-f0-9]{64})\/(start|json)$/.exec(p);
  if (e)
    return m === "POST" && e[2] === "start"
      ? { ok: true, kind: "exec-start", id: e[1] as string }
      : m === "GET" && e[2] === "json"
        ? { ok: true, kind: "exec-inspect", id: e[1] as string }
        : no("that exec call is refused");
  if (m === "POST" && p === "/networks/create") return { ok: true, kind: "network-create" };
  // how many networks the host has left (server health, 12 Nov): the list of networks, answered with their subnets only (no names, labels or containers), and with no filters asked for
  if (m === "GET" && p === "/networks")
    return [...r.query.keys()].length === 0
      ? { ok: true, kind: "network-subnets" }
      : no("the list of networks is read whole, as subnets only");
  const net = /^\/networks\/([A-Za-z0-9_-]{1,100})(?:\/(connect|disconnect))?$/.exec(p);
  // the ingress leaves a site's old network (made before 12 Nov from Docker's pools) so it can be made again in the site range, only while none of the site's containers is on it
  if (net && net[2] === "disconnect")
    // the same for an agent computer's, a workspace's and the Space browser's own network, which go and are made again when the internet setting changes (731)
    return m === "POST" &&
      (NET_NAME.test(net[1] as string) ||
        COMPUTER_NET.test(net[1] as string) ||
        WS_NET.test(net[1] as string) ||
        isSbrowserNet(net[1] as string))
      ? { ok: true, kind: "network-disconnect", network: net[1] as string }
      : no("only the ingress leaves a site's network");
  // the shared workspaces' network may be read (its subnet and options, for the daemon's guard and the module's check), never removed or joined here
  if (net && net[1] === WS_SHARED_NET && m === "GET" && !net[2]) return { ok: true, kind: "plain" };
  if (
    net &&
    (NET_NAME.test(net[1] as string) ||
      COMPUTER_NET.test(net[1] as string) ||
      WS_NET.test(net[1] as string) ||
      isSbrowserNet(net[1] as string))
  ) {
    if (m === "GET" && !net[2]) return { ok: true, kind: "plain" };
    if (m === "DELETE" && !net[2]) return { ok: true, kind: "plain" };
    if (m === "POST" && net[2] === "connect") return { ok: true, kind: "network-connect", network: net[1] as string };
  }
  if (net)
    return no("only a site's, a computer's or the Space browser's own network may be read, made, joined or removed");
  if (m === "DELETE" && /^\/volumes\/vyre-site-[a-z0-9]{1,12}-(postgres|redis)-data$/.test(p))
    return { ok: true, kind: "plain" };
  if (m === "DELETE" && PROFILE_VOLUME.test(p.replace(/^\/volumes\//, ""))) return { ok: true, kind: "plain" };
  if (m === "DELETE" && isSbrowserVolume(p.replace(/^\/volumes\//, ""))) return { ok: true, kind: "plain" };
  // the old shared volume may be read (whether it is there), never written or removed from a Space's own container's side
  if (m === "GET" && p === `/volumes/${SBROWSER_VOLUME}`) return { ok: true, kind: "plain" };
  if (m === "DELETE" && WS_VOLUME.test(p.replace(/^\/volumes\//, ""))) return { ok: true, kind: "plain" };
  if (m === "GET" && WS_PROJECT_VOLUME.test(p.replace(/^\/volumes\//, ""))) return { ok: true, kind: "plain" };
  if (m === "POST" && p === "/volumes/create") return { ok: true, kind: "volume-create" };
  return no("the sites runner does not do that");
}

/** What a site's container may be asked, by method and query. */
export function siteAllows(action: string, method: string, query: URLSearchParams): boolean {
  if (action === "archive")
    return (
      (method === "PUT" && query.get("path") === "/tmp") ||
      // a database dump written under /tmp/vyre-backup by a backup, read out once
      (method === "GET" && /^\/tmp\/vyre-backup[A-Za-z0-9._-]{0,64}$/.test(query.get("path") ?? ""))
    );
  return action !== "wait";
}

/** What a computer's container may be asked: everything a site's may, and read and write inside its own home. The removal helper is the one container that is waited for. */
export function computerAllows(action: string, method: string, query: URLSearchParams, helper: boolean): boolean {
  if (helper) return action === "start" || action === "wait" || action === "remove" || action === "json";
  if (action === "wait" || action === "stats") return false; // CPU and memory are read for a site's containers only
  if (action === "archive") return archiveOk(method, query);
  return true;
}
