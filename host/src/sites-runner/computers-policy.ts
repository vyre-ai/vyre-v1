// What the runner lets through for AGENT COMPUTERS (a Team Space server has no Docker socket for vyred; this runner, which alone holds it, makes the computers too). The same pattern as a site:
// every request is judged here before Docker sees it, and anything not named is refused. An agent computer is one container vyre-comp-<id> from the agent-computer image, labelled
// vyre.computer=<id> and vyre.agent=<agent>, with a named volume vyre-comp-<id>-profile for its profile disk and a network of its own, vyre-compnet-<id>, so one agent's computer cannot
// reach another's (Docker keeps two user networks apart) and nothing reaches vyred but the one route agentd posts to. It runs with every capability dropped, no new privileges, a seccomp
// profile, a CPU, memory and process cap, rotated logs, and no host folder, device, port or namespace. Exec, archive and logs are allowed only on containers that carry vyre.computer, and
// archive only inside the computer's own home. Mirrors modules/computers reviewComputerConfig, which a computer's config must pass before it is even sent.
import { totalmem } from "node:os";

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The proxy variables a box is given while the Space has an "Internet address" (lib/internet-door.ts doorEnv): the way out is Vyre's door by its alias, nothing else. */
export const isDoorEnv = (e: string): boolean =>
  /^(HTTP_PROXY|HTTPS_PROXY|http_proxy|https_proxy)=http:\/\/[a-z0-9-]{1,63}:\d{1,5}$/.test(e) ||
  /^(NO_PROXY|no_proxy)=vyre-host,localhost,127\.0\.0\.1$/.test(e) ||
  e === "NODE_USE_ENV_PROXY=1";

/** cmt_<uuid with dashes>, as modules/computers mints it. */
export const COMPUTER_ID = /^cmt_[a-z0-9-]{8,64}$/;
const hexOf = (id: string): string => id.replace(/^cmt_/, "");
/** The container's name: vyre-comp-<id without cmt_>, which is what the module names it. */
export const computerName = (id: string): string => `vyre-comp-${hexOf(id)}`;
/** The computer's own network. */
export const computerNet = (id: string): string => `vyre-compnet-${hexOf(id).replace(/-/g, "").slice(-16)}`;
export const COMPUTER_NAME = /^vyre-comp-[a-z0-9-]{8,64}$/;
export const COMPUTER_NET = /^vyre-compnet-[a-z0-9]{1,16}$/;
export const PROFILE_VOLUME = /^vyre-comp-[a-z0-9-]{8,64}-profile$/;
export const HELPER_NAME_RE = /^vyre-comp-[a-z0-9-]{8,64}-home-rm$/;
/** The agent computer image and its tag: the default, or the registry copy. More can be named for a server in VYRE_COMPUTER_IMAGES (comma separated repositories). */
export function computerImages(extra = process.env["VYRE_COMPUTER_IMAGES"] ?? ""): RegExp {
  const repos = [
    "vyre/agent-computer",
    "ghcr.io/vyre-ai/agent-computer",
    ...extra
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[a-z0-9][a-z0-9./_-]{0,100}$/.test(s)),
  ];
  return new RegExp(
    `^(${repos.map((r) => r.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")}):[A-Za-z0-9_.-]{1,64}$`,
  );
}
/** The same two repositories by digest (`repo@sha256:<64 hex>`): immutable, so a tag cannot be swapped under a server. Nothing else, and no other repository, by digest. */
export const COMPUTER_DIGEST = /^(vyre\/agent-computer|ghcr\.io\/vyre-ai\/agent-computer)@sha256:[0-9a-f]{64}$/;
export const isComputerImage = (name: string): boolean => computerImages().test(name) || COMPUTER_DIGEST.test(name);

export const MAX = { nanoCpus: 4e9, memory: 8 * 1024 ** 3, pids: 2048 };
export const LOGS = { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } };
export const GUEST_HOME = "/home/agent";
export const PROFILE_GUEST = "/home/agent/.profile-disk";
/** The one script the removal helper runs (modules/computers/handlers/home-fs.ts keeps the same text; a test holds the two together). */
export const HOME_RM_SCRIPT =
  'mode=f; for p in "$@"; do if [ "$p" = "::" ]; then mode=d; continue; fi; if [ "$mode" = f ]; then rm -f -- "$p"; else rmdir -- "$p" 2>/dev/null; fi; done; true';

const TOP_KEYS = new Set([
  "Image",
  "Hostname",
  "User",
  "WorkingDir",
  "Cmd",
  "Env",
  "Labels",
  "StopTimeout",
  "HostConfig",
  "NetworkingConfig",
]);
const HOST_KEYS = new Set([
  "Binds",
  "ReadonlyRootfs",
  "Tmpfs",
  "CapDrop",
  "CapAdd",
  "SecurityOpt",
  "Privileged",
  "NetworkMode",
  "PidMode",
  "IpcMode",
  "UsernsMode",
  "Devices",
  "PidsLimit",
  "Memory",
  "MemorySwap",
  "NanoCpus",
  "Init",
  "AutoRemove",
  "Ulimits",
  "LogConfig",
  "ExtraHosts",
  "Dns",
]);
const emptyish = (v: unknown): boolean =>
  v === undefined ||
  v === null ||
  v === false ||
  v === "" ||
  (Array.isArray(v) && v.length === 0) ||
  (isObj(v) && Object.keys(v).length === 0);

/** The id a computer's labels name, or null. */
export function computerOf(labels: Record<string, string> | null | undefined): string | null {
  const id = labels?.["vyre.computer"] ?? "";
  return COMPUTER_ID.test(id) ? id : null;
}

/** A computer's container create body, or why it is refused. Returns the body with the drop of every capability, the log rotation and the privileged switch written in. */
export function computerBody(name: string, body: unknown): { body: Record<string, unknown> } | { why: string } {
  if (!isObj(body)) return { why: "the container config is not an object" };
  for (const k of Object.keys(body))
    if (!TOP_KEYS.has(k) && !emptyish(body[k])) return { why: `a computer container may not set ${k}` };
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  const id = String(labels["vyre.computer"] ?? "");
  if (!COMPUTER_ID.test(id)) return { why: "a container must carry vyre.computer=<computer>" };
  for (const k of Object.keys(labels))
    if (k !== "vyre.computer" && k !== "vyre.agent")
      return { why: `a computer container may not carry the label ${k}` };
  if ("vyre.ingress" in labels) return { why: "a computer container cannot be the ingress" };
  if (name !== computerName(id)) return { why: "a computer container is named vyre-comp-<its computer>" };
  if (!isComputerImage(String(body["Image"] ?? ""))) return { why: "a computer runs the agent computer image" };
  if (body["Hostname"] !== undefined && body["Hostname"] !== name && body["Hostname"] !== "computer")
    return { why: "a computer's hostname is the word computer (or, from an older server, its container name)" };
  const env = Array.isArray(body["Env"]) ? (body["Env"] as unknown[]) : [];
  for (const e of env)
    if (typeof e !== "string" || !(/^(VYRE_COMPUTER_ID|VYRE_AGENT_ID|VYRE_TAB_LIMIT)=[A-Za-z0-9_.:-]{0,100}$/.test(e) || isDoorEnv(e)))
      return { why: "a computer's environment is its id, its agent and its tab limit" };
  const h = isObj(body["HostConfig"]) ? body["HostConfig"] : null;
  if (!h) return { why: "a computer container needs its limits" };
  if (h["Privileged"] === true) return { why: "privileged containers are refused" };
  for (const k of Object.keys(h))
    if (!HOST_KEYS.has(k) && !emptyish(h[k])) return { why: `a computer container may not set HostConfig.${k}` };
  if (h["NetworkMode"] !== computerNet(id)) return { why: "a computer is on its own network only" };
  if (!emptyish(h["PidMode"])) return { why: "the host pid namespace is refused (PidMode)" };
  if (h["IpcMode"] !== undefined && h["IpcMode"] !== "private") return { why: "a computer's ipc namespace is private" };
  if (!emptyish(h["UsernsMode"])) return { why: "a user namespace mode is refused" };
  if (!emptyish(h["Devices"])) return { why: "devices are refused (Devices)" };
  if (!emptyish(h["ExtraHosts"]) || !emptyish(h["Dns"]))
    return { why: "a computer takes no extra hosts or DNS servers" };
  if (!emptyish(h["CapAdd"])) return { why: "a computer container gets no capability (CapAdd)" };
  if (!Array.isArray(h["CapDrop"]) || !(h["CapDrop"] as unknown[]).includes("ALL"))
    return { why: "every capability must be dropped" };
  const sec = Array.isArray(h["SecurityOpt"]) ? (h["SecurityOpt"] as unknown[]) : [];
  if (!sec.includes("no-new-privileges:true") && !sec.includes("no-new-privileges"))
    return { why: "new privileges must be off" };
  let seccomp = false;
  for (const o of sec) {
    if (o === "no-new-privileges:true" || o === "no-new-privileges") continue;
    if (typeof o === "string" && o.startsWith("seccomp=") && o !== "seccomp=unconfined") {
      try {
        const p = JSON.parse(o.slice(8)) as { defaultAction?: unknown };
        if (
          p.defaultAction === "SCMP_ACT_ERRNO" ||
          p.defaultAction === "SCMP_ACT_KILL" ||
          p.defaultAction === "SCMP_ACT_KILL_PROCESS"
        ) {
          seccomp = true;
          continue;
        }
      } catch {
        /* not a profile */
      }
      return { why: "the seccomp profile must deny what it does not name" };
    }
    return { why: "a computer container takes no security option but no-new-privileges and a seccomp profile" };
  }
  if (!seccomp) return { why: "a computer container needs its seccomp profile" };
  const binds = Array.isArray(h["Binds"]) ? (h["Binds"] as unknown[]) : [];
  for (const b of binds) {
    if (b !== `${name}-profile:${PROFILE_GUEST}:rw` && b !== `${name}-profile:${PROFILE_GUEST}`)
      return { why: "host folders are refused: a computer mounts only its own profile volume" };
  }
  const tmpfs = isObj(h["Tmpfs"]) ? h["Tmpfs"] : {};
  if (Object.keys(tmpfs).some((k) => k !== "/tmp" && k !== "/dev/shm"))
    return { why: "only /tmp and /dev/shm may be a tmpfs" };
  const nano = Number(h["NanoCpus"]),
    mem = Number(h["Memory"]),
    pids = Number(h["PidsLimit"]);
  if (!(nano > 0 && nano <= MAX.nanoCpus)) return { why: "a computer needs a CPU cap of at most 4 CPUs" };
  if (!(mem > 0 && mem <= MAX.memory) || Number(h["MemorySwap"]) !== mem)
    return { why: "a computer needs a memory cap of at most 8 GB and no swap" };
  if (!(pids > 0 && pids <= MAX.pids)) return { why: "a computer needs a process cap of at most 2048" };
  const ul = Array.isArray(h["Ulimits"]) ? (h["Ulimits"] as unknown[]) : [];
  if (ul.some((u) => !isObj(u) || (u["Name"] !== "nofile" && u["Name"] !== "core")))
    return { why: "a computer takes no ulimit but nofile and core" };
  if (h["AutoRemove"] === true) return { why: "a computer is removed by Vyre, not by Docker" };
  const net =
    isObj(body["NetworkingConfig"]) && isObj(body["NetworkingConfig"]["EndpointsConfig"])
      ? Object.keys(body["NetworkingConfig"]["EndpointsConfig"])
      : [];
  if (net.some((n) => n !== computerNet(id))) return { why: "a computer joins its own network only" };
  return {
    body: { ...body, HostConfig: { ...h, CapAdd: [], Privileged: false, LogConfig: LOGS, Devices: [], PidMode: "" } },
  };
}

/** The helper that deletes files in a computer's home (archive cannot delete): the same image on no network, sharing only that computer's volumes, running only the fixed script. */
export function helperBody(name: string, body: unknown): { body: Record<string, unknown> } | { why: string } {
  if (!HELPER_NAME_RE.test(name)) return { why: "a helper is named vyre-comp-<its computer>-home-rm" };
  if (!isObj(body)) return { why: "the container config is not an object" };
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  const id = String(labels["vyre.computer"] ?? "");
  if (!COMPUTER_ID.test(id) || `${computerName(id)}-home-rm` !== name || labels["vyre.helper"] !== "home-rm")
    return { why: "a helper carries vyre.computer=<its computer> and vyre.helper=home-rm" };
  for (const k of Object.keys(labels))
    if (k !== "vyre.computer" && k !== "vyre.helper") return { why: `a helper may not carry the label ${k}` };
  if (!isComputerImage(String(body["Image"] ?? ""))) return { why: "a helper runs the agent computer image" };
  const cmd = Array.isArray(body["Cmd"]) ? (body["Cmd"] as unknown[]) : [];
  if (cmd[0] !== "sh" || cmd[1] !== "-c" || cmd[2] !== HOME_RM_SCRIPT || !cmd.every((c) => typeof c === "string"))
    return { why: "a helper runs only the removal script" };
  const paths = cmd.slice(4) as string[];
  if (paths.some((p) => p !== "::" && !(p.startsWith(`${GUEST_HOME}/`) && !p.includes("/../") && !p.endsWith("/.."))))
    return { why: "a helper removes only inside the computer's home" };
  for (const k of Object.keys(body))
    if (
      !["Image", "Entrypoint", "Cmd", "User", "NetworkDisabled", "HostConfig", "Labels"].includes(k) &&
      !emptyish(body[k])
    )
      return { why: `a helper may not set ${k}` };
  const h = isObj(body["HostConfig"]) ? body["HostConfig"] : null;
  if (!h) return { why: "a helper needs its host config" };
  const from = Array.isArray(h["VolumesFrom"]) ? (h["VolumesFrom"] as unknown[]) : [];
  if (from.length !== 1 || from[0] !== computerName(id))
    return { why: "a helper shares only its own computer's volumes" };
  if (h["NetworkMode"] !== "none") return { why: "a helper has no network" };
  if (h["Privileged"] === true) return { why: "privileged containers are refused" };
  for (const k of Object.keys(h))
    if (
      !["VolumesFrom", "CapDrop", "SecurityOpt", "NetworkMode", "Privileged", "AutoRemove"].includes(k) &&
      !emptyish(h[k])
    )
      return { why: `a helper may not set HostConfig.${k}` };
  return {
    body: {
      ...body,
      NetworkDisabled: true,
      HostConfig: {
        VolumesFrom: from,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
        NetworkMode: "none",
        Privileged: false,
        AutoRemove: false,
        Memory: 256 * 1024 * 1024,
        PidsLimit: 64,
      },
    },
  };
}

/** A computer's network: a plain bridge with its label. Containers on it reach the internet and the one ingress that joins it, and no other computer's network. */
export function computerNetworkBody(body: unknown): { body: Record<string, unknown> } | { why: string } {
  if (!isObj(body)) return { why: "the network config is not an object" };
  for (const k of Object.keys(body))
    if (!["Name", "Driver", "Labels", "CheckDuplicate", "Internal", "Options"].includes(k))
      return { why: `a computer network may not set ${k}` };
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  const id = String(labels["vyre.computer"] ?? "");
  if (!COMPUTER_ID.test(id)) return { why: "a computer network carries vyre.computer=<computer>" };
  if (body["Name"] !== computerNet(id)) return { why: "a computer network is named vyre-compnet-<its computer>" };
  if (body["Driver"] !== undefined && body["Driver"] !== "bridge") return { why: "a computer network is a bridge" };
  if (isObj(body["Options"]) && Object.keys(body["Options"]).some((k) => k !== "com.docker.network.bridge.enable_icc"))
    return { why: "a computer network takes no driver options" };
  return {
    body: {
      Name: body["Name"],
      Driver: "bridge",
      CheckDuplicate: true,
      Labels: { "vyre.computer": id },
      ...(body["Internal"] === true ? { Internal: true } : {}),
    },
  };
}

/** Archive on a computer: its own home only, to read or to write. */
export function archiveOk(method: string, query: URLSearchParams): boolean {
  const p = query.get("path") ?? "";
  if (method !== "GET" && method !== "PUT" && method !== "HEAD") return false;
  if (p.includes("..")) return false;
  return p === GUEST_HOME || p === `${GUEST_HOME}/.` || p.startsWith(`${GUEST_HOME}/`);
}

// ---- the Space browser (images/space-browser): one container for the Space host, `vyre-sbrowser`, labelled vyre.sbrowser=1, with its profiles on the named volume `vyre-sbrowser-data` and a network of its
// own, `vyre-sbrowsernet`, so it cannot reach an agent computer or a site and only the ingress that joins it (the one route the Vault channel posts to) can reach it. The same confinement as a computer:
// every capability dropped, no new privileges, a seccomp profile, caps on CPU, memory and processes, no host folder, device, port or namespace. Exec and logs; one archive, into a profile's folder (migration); no wait.

export const SBROWSER_NAME = "vyre-sbrowser";
export const SBROWSER_NET = "vyre-sbrowsernet";
export const SBROWSER_VOLUME = "vyre-sbrowser-data";
/** Where the old shared volume is mounted, read-only, in a Space's one-shot migration container (never in a browser container: it holds every Space's cookies). */
export const SBROWSER_OLD_GUEST = "/old-data";
/** A Space's one-shot migration container: `vyre-sbmig-<space id>`. */
export const SBMIG_NAME_RE = /^vyre-sbmig-([A-Za-z0-9][A-Za-z0-9_-]{2,60})$/;
/** The Space browser container: the shared one every Space of a host used before (`vyre-sbrowser`), or a Space's own, `vyre-sbrowser-<space id>`. */
export const SBROWSER_NAME_RE = /^vyre-sbrowser(?:-[A-Za-z0-9][A-Za-z0-9_-]{2,60})?$/;
export const isSbrowserName = (n: string): boolean => SBROWSER_NAME_RE.test(n);
/** A container's own network and volume: the shared names for the shared one, `<name>net` and `<name>-data` for a Space's own. */
export const sbrowserNetOf = (name: string): string => (name === SBROWSER_NAME ? SBROWSER_NET : `${name}net`);
export const sbrowserVolumeOf = (name: string): string => `${name}-data`;
/** A Space browser network or volume by name (the runner makes, reads and removes these only). */
export const isSbrowserNet = (n: string): boolean =>
  n === SBROWSER_NET || (n.endsWith("net") && isSbrowserName(n.slice(0, -3)));
export const isSbrowserVolume = (n: string): boolean => n.endsWith("-data") && isSbrowserName(n.slice(0, -5));
export const SBROWSER_DATA_GUEST = "/data";

/** The Space browser image and its tag: the default, or the registry copy. More can be named for a server in VYRE_SBROWSER_IMAGES (comma separated repositories). */
export function sbrowserImages(extra = process.env["VYRE_SBROWSER_IMAGES"] ?? ""): RegExp {
  const repos = [
    "vyre/space-browser",
    "ghcr.io/vyre-ai/space-browser",
    "ghcr.io/vyre-ai/vyre-browser",
    ...extra
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[a-z0-9][a-z0-9./_-]{0,100}$/.test(s)),
  ];
  return new RegExp(
    `^(${repos.map((r) => r.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")}):[A-Za-z0-9_.-]{1,64}$`,
  );
}
export const SBROWSER_DIGEST =
  /^(vyre\/space-browser|ghcr\.io\/vyre-ai\/space-browser|ghcr\.io\/vyre-ai\/vyre-browser)@sha256:[0-9a-f]{64}$/;
export const isSbrowserImage = (name: string): boolean => sbrowserImages().test(name) || SBROWSER_DIGEST.test(name);

/** Is this container the Space browser's (by its labels)? */
export const sbrowserOf = (labels: Record<string, string> | null | undefined): boolean =>
  labels?.["vyre.sbrowser"] === "1";

/**
 * How large the runner lets the Space browser's container be (owner, 12 Nov: many agents' browsers at once on a big server). The bound follows the HOST, read by the runner itself, never what the daemon
 * asks for: memory at most the host's memory less the 1536 MB the OS and Vyre keep (modules/computers/capacity.ts HEADROOM_MB), and a task cap that matches the browsers that memory holds (512 MB and 100 tasks
 * for browserd, 256 MB and about 120 tasks a browser, plus a margin). A body above either is refused with a plain reason. Memory never above the host less 1536 MB (at least 1 GB); tasks never under the 2048 allowed before.
 */
export interface SbrowserHost {
  memoryBytes: number;
}
export const sbrowserHost = (): SbrowserHost => ({ memoryBytes: totalmem() });
export function sbrowserBounds(host: SbrowserHost): { memory: number; pids: number; nanoCpus: number } {
  const MB = 1024 * 1024;
  // the floor is the smaller of the old 8 GB and the host less its headroom, so a small host is never given more than it has (fifth look); never under 1 GB
  const hostLess = Math.floor(host.memoryBytes / MB) - 1536;
  const memMb = Math.max(1024, Math.min(8192, hostLess), hostLess);
  const browsers = Math.max(1, Math.floor((memMb - 512) / 256));
  return { memory: memMb * MB, pids: Math.max(MAX.pids, 100 + 120 * browsers + 256), nanoCpus: MAX.nanoCpus };
}

/** The Space browser's container create body, or why it is refused. `host` is this computer as the runner reads it (tests pass one). */
export function sbrowserBody(
  name: string,
  body: unknown,
  host: SbrowserHost = sbrowserHost(),
): { body: Record<string, unknown> } | { why: string } {
  if (!isObj(body)) return { why: "the container config is not an object" };
  for (const k of Object.keys(body))
    if (!TOP_KEYS.has(k) && !emptyish(body[k])) return { why: `the Space browser container may not set ${k}` };
  if (!isSbrowserName(name))
    return { why: "the Space browser container is named vyre-sbrowser or vyre-sbrowser-<space id>" };
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  if (labels["vyre.sbrowser"] !== "1") return { why: "the Space browser container must carry vyre.sbrowser=1" };
  for (const k of Object.keys(labels))
    if (k !== "vyre.sbrowser") return { why: `the Space browser container may not carry the label ${k}` };
  if (!isSbrowserImage(String(body["Image"] ?? ""))) return { why: "the Space browser runs the Space browser image" };
  if (body["Hostname"] !== undefined && body["Hostname"] !== name)
    return { why: "the Space browser's hostname is its container name" };
  const env = Array.isArray(body["Env"]) ? (body["Env"] as unknown[]) : [];
  for (const e of env)
    if (
      typeof e !== "string" ||
      !(/^VYRE_BROWSER_(MAX_RUNNING|IDLE_MINUTES|SWEEP_SECONDS|ORPHAN_MINUTES)=[0-9.]{1,8}$/.test(e) || isDoorEnv(e))
    )
      return { why: "the Space browser's environment is its limits and idle time" };
  const h = isObj(body["HostConfig"]) ? body["HostConfig"] : null;
  if (!h) return { why: "the Space browser container needs its limits" };
  if (h["Privileged"] === true) return { why: "privileged containers are refused" };
  for (const k of Object.keys(h))
    if (!HOST_KEYS.has(k) && !emptyish(h[k])) return { why: `the Space browser container may not set HostConfig.${k}` };
  if (h["NetworkMode"] !== sbrowserNetOf(name)) return { why: "the Space browser is on its own network only" };
  if (!emptyish(h["PidMode"])) return { why: "the host pid namespace is refused (PidMode)" };
  if (h["IpcMode"] !== undefined && h["IpcMode"] !== "private")
    return { why: "the Space browser's ipc namespace is private" };
  if (!emptyish(h["UsernsMode"])) return { why: "a user namespace mode is refused" };
  if (!emptyish(h["Devices"])) return { why: "devices are refused (Devices)" };
  if (!emptyish(h["ExtraHosts"]) || !emptyish(h["Dns"]))
    return { why: "the Space browser takes no extra hosts or DNS servers" };
  if (!emptyish(h["CapAdd"])) return { why: "the Space browser container gets no capability (CapAdd)" };
  if (!Array.isArray(h["CapDrop"]) || !(h["CapDrop"] as unknown[]).includes("ALL"))
    return { why: "every capability must be dropped" };
  const sec = Array.isArray(h["SecurityOpt"]) ? (h["SecurityOpt"] as unknown[]) : [];
  if (!sec.includes("no-new-privileges:true") && !sec.includes("no-new-privileges"))
    return { why: "new privileges must be off" };
  let seccomp = false;
  for (const o of sec) {
    if (o === "no-new-privileges:true" || o === "no-new-privileges") continue;
    if (typeof o === "string" && o.startsWith("seccomp=") && o !== "seccomp=unconfined") {
      try {
        const p = JSON.parse(o.slice(8)) as { defaultAction?: unknown };
        if (
          p.defaultAction === "SCMP_ACT_ERRNO" ||
          p.defaultAction === "SCMP_ACT_KILL" ||
          p.defaultAction === "SCMP_ACT_KILL_PROCESS"
        ) {
          seccomp = true;
          continue;
        }
      } catch {
        /* refused below */
      }
      return { why: "the seccomp profile must deny what it does not name" };
    }
    return { why: "the Space browser container takes no security option but no-new-privileges and a seccomp profile" };
  }
  if (!seccomp) return { why: "the Space browser container needs its seccomp profile" };
  const binds = Array.isArray(h["Binds"]) ? (h["Binds"] as unknown[]) : [];
  // a browser container mounts its own volume and nothing else: the old shared volume holds every Space's cookies, so no browser container mounts it, not even read-only (the copy runs in sbmigrationBody's one-shot container)
  const own = sbrowserVolumeOf(name);
  for (const b of binds)
    if (b !== `${own}:${SBROWSER_DATA_GUEST}:rw` && b !== `${own}:${SBROWSER_DATA_GUEST}`)
      return { why: "host folders are refused: the Space browser mounts only its own profile volume" };
  const tmpfs = isObj(h["Tmpfs"]) ? h["Tmpfs"] : {};
  if (Object.keys(tmpfs).some((k) => k !== "/tmp" && k !== "/dev/shm"))
    return { why: "only /tmp and /dev/shm may be a tmpfs" };
  const nano = Number(h["NanoCpus"]),
    mem = Number(h["Memory"]),
    pids = Number(h["PidsLimit"]);
  const bound = sbrowserBounds(host);
  if (!(nano > 0 && nano <= bound.nanoCpus)) return { why: "the Space browser needs a CPU cap of at most 4 CPUs" };
  if (!(mem > 0 && mem <= bound.memory) || Number(h["MemorySwap"]) !== mem)
    return {
      why: `the Space browser needs a memory cap of at most ${Math.round(bound.memory / 1024 ** 2)} MB on this server (its memory less what the system keeps) and no swap`,
    };
  if (!(pids > 0 && pids <= bound.pids))
    return {
      why: `the Space browser needs a process cap of at most ${bound.pids} on this server (what its memory's browsers need)`,
    };
  const ul = Array.isArray(h["Ulimits"]) ? (h["Ulimits"] as unknown[]) : [];
  if (ul.some((u) => !isObj(u) || (u["Name"] !== "nofile" && u["Name"] !== "core")))
    return { why: "the Space browser takes no ulimit but nofile and core" };
  if (h["AutoRemove"] === true) return { why: "the Space browser is removed by Vyre, not by Docker" };
  const net =
    isObj(body["NetworkingConfig"]) && isObj(body["NetworkingConfig"]["EndpointsConfig"])
      ? Object.keys(body["NetworkingConfig"]["EndpointsConfig"])
      : [];
  if (net.some((n) => n !== sbrowserNetOf(name))) return { why: "the Space browser joins its own network only" };
  return {
    body: { ...body, HostConfig: { ...h, CapAdd: [], Privileged: false, LogConfig: LOGS, Devices: [], PidMode: "" } },
  };
}

/**
 * The one-shot container that copies a Space's saved sign-ins from the old shared volume into its own (browserd adopt-run.ts): the browser image, the fixed command, the old shared volume read-only at /old-data and
 * that Space's own volume read-write at /data and nothing else, no network, no capability, small caps. Waited for, then removed.
 */
export function sbmigrationBody(name: string, body: unknown): { body: Record<string, unknown> } | { why: string } {
  const m = SBMIG_NAME_RE.exec(name);
  if (!m) return { why: "the migration container is named vyre-sbmig-<space id>" };
  if (!isObj(body)) return { why: "the container config is not an object" };
  const space = m[1] as string;
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  if (labels["vyre.sbrowser-migrate"] !== space || Object.keys(labels).length !== 1)
    return { why: "the migration container carries only vyre.sbrowser-migrate=<its Space id>" };
  if (!isSbrowserImage(String(body["Image"] ?? "")))
    return { why: "the migration container runs the Space browser image" };
  const cmd = Array.isArray(body["Cmd"]) ? (body["Cmd"] as unknown[]) : [];
  if (cmd.length !== 2 || cmd[0] !== "node" || cmd[1] !== "/opt/browserd/adopt-run.ts")
    return { why: "the migration container runs only the adopt program" };
  const env = Array.isArray(body["Env"]) ? (body["Env"] as unknown[]) : [];
  for (const e of env)
    if (e !== `VYRE_ADOPT_SPACE=${space}` && e !== "VYRE_ADOPT_ALL=1")
      return { why: "the migration container's environment is its Space id and one flag" };
  for (const k of Object.keys(body))
    if (!TOP_KEYS.has(k) && !emptyish(body[k])) return { why: `the migration container may not set ${k}` };
  const h = isObj(body["HostConfig"]) ? body["HostConfig"] : null;
  if (!h) return { why: "the migration container needs its limits" };
  if (h["Privileged"] === true) return { why: "privileged containers are refused" };
  for (const k of Object.keys(h))
    if (!HOST_KEYS.has(k) && !emptyish(h[k])) return { why: `the migration container may not set HostConfig.${k}` };
  if (h["NetworkMode"] !== "none") return { why: "the migration container has no network" };
  if (!emptyish(h["PidMode"]) || !emptyish(h["UsernsMode"]) || !emptyish(h["Devices"]) || !emptyish(h["CapAdd"]))
    return { why: "the migration container takes no host namespace, device or capability" };
  if (!Array.isArray(h["CapDrop"]) || !(h["CapDrop"] as unknown[]).includes("ALL"))
    return { why: "every capability must be dropped" };
  const sec = Array.isArray(h["SecurityOpt"]) ? (h["SecurityOpt"] as unknown[]) : [];
  if (!sec.includes("no-new-privileges:true")) return { why: "new privileges must be off" };
  const binds = Array.isArray(h["Binds"]) ? (h["Binds"] as unknown[]) : [];
  const want = [
    `${SBROWSER_VOLUME}:${SBROWSER_OLD_GUEST}:ro`,
    `${sbrowserVolumeOf(`vyre-sbrowser-${space}`)}:${SBROWSER_DATA_GUEST}:rw`,
  ];
  if (binds.length !== 2 || !want.every((w) => binds.includes(w)))
    return {
      why: "the migration container mounts the old shared volume read-only and that Space's own volume, nothing else",
    };
  const mem = Number(h["Memory"]);
  if (!(mem > 0 && mem <= 1024 * 1024 * 1024) || Number(h["MemorySwap"]) !== mem)
    return { why: "the migration container needs a memory cap of at most 1 GB and no swap" };
  if (!(Number(h["PidsLimit"]) > 0 && Number(h["PidsLimit"]) <= 256))
    return { why: "the migration container needs a process cap" };
  if (!(Number(h["NanoCpus"]) > 0 && Number(h["NanoCpus"]) <= 2e9))
    return { why: "the migration container needs a CPU cap of at most 2" };
  if (h["AutoRemove"] === true) return { why: "the migration container is removed by Vyre, not by Docker" };
  return {
    body: {
      ...body,
      HostConfig: {
        ...h,
        CapAdd: [],
        Privileged: false,
        LogConfig: LOGS,
        Devices: [],
        PidMode: "",
        NetworkMode: "none",
      },
    },
  };
}

/** What the migration container may be asked: read, start, wait, read its log, remove. Never exec, never an archive. */
export function sbmigrationAllows(action: string): boolean {
  return ["json", "logs", "start", "wait", "remove", "stop"].includes(action);
}

/** The Space browser's network: a plain bridge with its label. Only it and the ingress join. */
export function sbrowserNetworkBody(body: unknown): { body: Record<string, unknown> } | { why: string } {
  if (!isObj(body)) return { why: "the network config is not an object" };
  for (const k of Object.keys(body))
    if (!["Name", "Driver", "Labels", "CheckDuplicate", "Internal", "Options", "IPAM"].includes(k))
      return { why: `the Space browser network may not set ${k}` };
  const labels = isObj(body["Labels"]) ? body["Labels"] : {};
  if (labels["vyre.sbrowser"] !== "1") return { why: "the Space browser network carries vyre.sbrowser=1" };
  if (typeof body["Name"] !== "string" || !isSbrowserNet(body["Name"]))
    return { why: "the Space browser network is named vyre-sbrowsernet or vyre-sbrowser-<space id>net" };
  if (body["Driver"] !== undefined && body["Driver"] !== "bridge")
    return { why: "the Space browser network is a bridge" };
  if (isObj(body["Options"]) && Object.keys(body["Options"]).some((k) => k !== "com.docker.network.bridge.enable_icc"))
    return { why: "the Space browser network takes no driver options" };
  // a Space's own network may carry one small block out of Vyre's range (10.213.0.0/16, a /28 on a 16-address boundary, its gateway the first address after the network's); the shared one carries none. Any other
  // address range is refused, so a network made here can never take a block that something else owns.
  let ipam: Record<string, unknown> | undefined;
  if (body["IPAM"] !== undefined) {
    if (body["Name"] === SBROWSER_NET) return { why: "the shared Space browser network takes no address block" };
    const i = body["IPAM"];
    const cfg = isObj(i) && Array.isArray(i["Config"]) ? (i["Config"] as unknown[]) : [];
    const c = cfg.length === 1 && isObj(cfg[0]) ? cfg[0] : null;
    const m = c ? /^10\.213\.(\d{1,3})\.(\d{1,3})\/28$/.exec(String(c["Subnet"] ?? "")) : null;
    const third = Number(m?.[1]);
    const fourth = Number(m?.[2]);
    if (
      !m ||
      !(third <= 255 && fourth <= 240 && fourth % 16 === 0) ||
      (isObj(i) && i["Driver"] !== undefined && i["Driver"] !== "default") ||
      (c && Object.keys(c).some((k) => k !== "Subnet" && k !== "Gateway")) ||
      (c && c["Gateway"] !== undefined && c["Gateway"] !== `10.213.${third}.${fourth + 1}`)
    )
      return { why: "a Space browser network takes one /28 block out of 10.213.0.0/16 and nothing else" };
    ipam = { Driver: "default", Config: [{ Subnet: String(c!["Subnet"]), Gateway: `10.213.${third}.${fourth + 1}` }] };
  }
  return {
    body: {
      Name: body["Name"],
      Driver: "bridge",
      CheckDuplicate: true,
      Labels: { "vyre.sbrowser": "1" },
      ...(ipam ? { IPAM: ipam } : {}),
      ...(body["Internal"] === true ? { Internal: true } : {}),
    },
  };
}

/** What the Space browser's container may be asked: read it, start, stop and remove it, run browserd's control program in it. Archive only as a PUT into one profile's folder (Chrome's data from an old computer); no wait. */
export function sbrowserAllows(action: string, method: string, query: URLSearchParams): boolean {
  // the one archive: Chrome's user-data of an old computer put into one profile's folder (migration), nothing read out and nothing anywhere else
  if (action === "archive")
    return method === "PUT" && /^\/data\/profiles\/[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(query.get("path") ?? "");
  return ["json", "logs", "start", "stop", "restart", "remove", "exec"].includes(action);
}
