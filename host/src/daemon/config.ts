// from vyre 0.6.9 core/config/index.js@dbd2dfbab (untilde, home, paths; the rest of that file is 0.6 settings and does not come over)
// Where vyred keeps things and what it was told at start. One data directory per Space host:
//   events.db   the event log (kernel, single writer)     modules.db  every module's tables (ctx.db)     logs.db  the log sink
//   vyred.pid   the last process                          vyred.json  port and url for the CLI           admin.token  the local admin bearer token (0600)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Role = "space" | "device" | "compute";

/** Resolve a leading ~ against the home directory. */
export const untilde = (p: string): string => p.replace(/^~(?=$|\/)/, os.homedir());

/** The data directory: --data-dir, else VYRE_DATA_DIR, else ~/.vyre. */
export function dataHome(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(untilde(env["VYRE_DATA_DIR"] || path.join(os.homedir(), ".vyre")));
}

export interface DaemonPaths {
  root: string;
  events: string;
  modules: string;
  logs: string;
  logDir: string;
  pid: string;
  info: string;
  adminToken: string;
}
export function pathsFor(root: string): DaemonPaths {
  return {
    root,
    events: path.join(root, "events.db"),
    modules: path.join(root, "modules.db"),
    logs: path.join(root, "logs.db"),
    logDir: path.join(root, "logs"),
    pid: path.join(root, "vyred.pid"),
    info: path.join(root, "vyred.json"),
    adminToken: path.join(root, "admin.token"),
  };
}

export function parseRoles(text: string): Role[] {
  const out: Role[] = [];
  for (const part of text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (part !== "space" && part !== "device" && part !== "compute")
      throw new Error(`unknown role "${part}": use space, device, space,device or compute`);
    if (!out.includes(part)) out.push(part);
  }
  if (!out.length) throw new Error("a role is needed: space, device, space,device or compute");
  // a compute computer is only that: it joins somebody else's Space and keeps no Space of its own
  if (out.includes("compute") && out.length > 1)
    throw new Error("the compute role runs alone: a computer that joins a Space for compute hosts no Space of its own");
  return out;
}

/** VYRE_ALSO_ADDRESS: https origins only, no path, no duplicates; anything else is a typo the boot refuses by name. */
export function alsoOf(text: string | undefined, lenient = false): string[] {
  const out: string[] = [];
  for (const raw of String(text ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)) {
    let u: URL;
    try {
      u = new URL(/^https?:\/\//.test(raw) ? raw : `https://${raw}`);
    } catch {
      if (lenient) continue;
      throw new Error(`VYRE_ALSO_ADDRESS: "${raw}" is not an address.`);
    }
    if (u.protocol !== "https:" || u.pathname !== "/" || u.search || u.hash || u.username || u.password || u.port) {
      if (lenient) continue;
      throw new Error(`VYRE_ALSO_ADDRESS: "${raw}" must be a plain https address such as https://vyre.example.com.`);
    }
    if (!out.includes(u.origin)) out.push(u.origin);
  }
  return out;
}

export interface DaemonConfig {
  roles: Role[];
  /** compute role: the Space to join (its address) and the one-time code from Console, Network, Add a computer; the code is needed only the first time */
  server?: string;
  join?: string;
  dataDir: string;
  /** Where this machine keeps the secrets that must not travel with a copy of the data folder (the wrap secret, host/src/seams/machine-key.ts): VYRE_KEY_DIR, a folder on the server itself (a Docker volume, in the VM on a Mac). Absent: they stay in the data folder (a person's own computer, tests). */
  keyDir?: string;
  /** the Space id; read from events.db when absent */
  space: string | null;
  host: string;
  /** 0 picks a free port */
  port: number;
  version: string;
  /** the person the local admin token acts as; defaults to the owner of the Space resource */
  owner: string | null;
  /** Caddy admin API, for the caddy probe */
  caddyAdmin: string;
  /** relay base URL; the time-skew probe reads its Date header */
  relayUrl: string | null;
  /** the relay a phone address is claimed at, and dialled for it when no relay is configured (VYRE_PHONE_RELAY_URL; staging points elsewhere) */
  phoneRelayUrl: string;
  /** the address people reach this Space at (own domain or relay name); the local URL when absent */
  address: string | null;
  /** hops in front of this server whose forwarded headers are believed (VYRE_TRUSTED_PROXIES, host/src/daemon/proxy-trust.ts); loopback always is. Empty = only this machine. */
  trustedProxies?: string;
  /** more public addresses beside the first, https origins (VYRE_ALSO_ADDRESS): the Space answers and signs people in there too, and keeps writing its connector and MCP addresses from the first */
  alsoAddresses?: string[];
  /** the installer's note of when the address or relay was last changed (VYRE_NETWORK_REV): the Space applies a changed value once, so re-running the installer with another address takes effect */
  networkRev?: string;
  /** what the host says about disk encryption (VYRE_DISK_ENCRYPTION: plain and provider are the person's choice at install, detected and detected_file are what the host saw at the last start) and when */
  diskChoice?: { kind: string; since?: string };
  /** Docker's data root as the host sees it (VYRE_DOCKER_ROOT_DIR, VYRE_DOCKER_ROOT_STATE: encrypted or plain): agent browser sign-ins live in Docker volumes there */
  dockerRoot?: { dir: string; state: string };
  /** `personal` while this daemon hosts a Personal Space (one person's desktop, ARCH 5.13); anything else, or absent, is a Team Space. */
  spaceKind?: "personal" | "team";
  /** the name a fresh Space is made with (--space-name or VYRE_SPACE_NAME); the Space id when absent */
  spaceName?: string;
  /** --peers (VYRE_PEERS=1): a Personal Space that may live on several computers (host/src/peers). It keeps a relay link once it has an owner, so a new computer can find it by name and the
   *  computers sync with each other; the relay is --relay when given, else the phone relay. The desktop app passes it for the Personal Space. */
  peers?: boolean;
  /** --peer-name (VYRE_PEER_NAME): what other computers call this one; the host name when absent. */
  peerName?: string;
  /** VYRE_PEER_KIND=server: an always-on server of a Personal Space (it takes the scheduled-work lease from a computer). */
  peerKind?: "computer" | "server";
  /** VYRE_PEER_JOIN: the one-time code from Settings, Computers, Add a server in a Personal Space. A fresh data directory joins that Space with it at the first start. */
  peerJoin?: string;
}

export const DEFAULTS = { host: "127.0.0.1", port: 8420, caddyAdmin: "http://127.0.0.1:2019" } as const;

const flag = (argv: readonly string[], name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
};

/** `vyred --role space --data-dir D --space spc_x --port 8420 --host 127.0.0.1`; every flag has an env twin (VYRE_ROLE, VYRE_DATA_DIR, VYRE_SPACE, VYRE_PORT, VYRE_HOST). */
function spaceKindOf(text: string | undefined): { spaceKind?: "personal" | "team" } {
  if (text === undefined || text === "") return {};
  if (text !== "personal" && text !== "team") throw new Error(`--space-kind must be personal or team, got "${text}"`);
  return { spaceKind: text };
}

export function loadConfig(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  version = "0.0.0",
): DaemonConfig {
  const portText = flag(argv, "port") ?? env["VYRE_PORT"];
  const port = portText === undefined ? DEFAULTS.port : Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error(`--port must be 0 to 65535, got "${String(portText)}"`);
  return {
    roles: parseRoles(flag(argv, "role") ?? env["VYRE_ROLE"] ?? "space"),
    dataDir: path.resolve(untilde(flag(argv, "data-dir") ?? dataHome(env))),
    ...(env["VYRE_KEY_DIR"] ? { keyDir: path.resolve(untilde(env["VYRE_KEY_DIR"])) } : {}),
    space: flag(argv, "space") ?? env["VYRE_SPACE"] ?? null,
    host: flag(argv, "host") ?? env["VYRE_HOST"] ?? DEFAULTS.host,
    ...((flag(argv, "server") ?? env["VYRE_SERVER"]) ? { server: (flag(argv, "server") ?? env["VYRE_SERVER"])! } : {}),
    ...((flag(argv, "join") ?? env["VYRE_JOIN"]) ? { join: (flag(argv, "join") ?? env["VYRE_JOIN"])! } : {}),
    port,
    version,
    owner: flag(argv, "owner") ?? env["VYRE_OWNER"] ?? null,
    caddyAdmin: flag(argv, "caddy-admin") ?? env["VYRE_CADDY_ADMIN"] ?? DEFAULTS.caddyAdmin,
    relayUrl: flag(argv, "relay") ?? env["VYRE_RELAY_URL"] ?? null,
    phoneRelayUrl: env["VYRE_PHONE_RELAY_URL"] ?? "wss://relay.vyre.run",
    // an address setting that is present but empty is no address (the installer writes VYRE_ADDRESS= for a relay Space)
    address: (flag(argv, "address") ?? env["VYRE_ADDRESS"] ?? "").trim() || null,
    ...(env["VYRE_TRUSTED_PROXIES"]?.trim() ? { trustedProxies: env["VYRE_TRUSTED_PROXIES"].trim() } : {}),
    ...(alsoOf(env["VYRE_ALSO_ADDRESS"], true).length ? { alsoAddresses: alsoOf(env["VYRE_ALSO_ADDRESS"], true) } : {}),
    ...(env["VYRE_NETWORK_REV"] ? { networkRev: env["VYRE_NETWORK_REV"] } : {}),
    ...(env["VYRE_DOCKER_ROOT_DIR"] && env["VYRE_DOCKER_ROOT_STATE"]
      ? { dockerRoot: { dir: env["VYRE_DOCKER_ROOT_DIR"], state: env["VYRE_DOCKER_ROOT_STATE"] } }
      : {}),
    ...(env["VYRE_DISK_ENCRYPTION"]
      ? {
          diskChoice: {
            kind: env["VYRE_DISK_ENCRYPTION"],
            ...(env["VYRE_DISK_ENCRYPTION_SINCE"] ? { since: env["VYRE_DISK_ENCRYPTION_SINCE"] } : {}),
          },
        }
      : {}),
    ...spaceKindOf(flag(argv, "space-kind") ?? env["VYRE_SPACE_KIND"]),
    ...((flag(argv, "space-name") ?? env["VYRE_SPACE_NAME"])
      ? { spaceName: (flag(argv, "space-name") ?? env["VYRE_SPACE_NAME"])! }
      : {}),
    ...(argv.includes("--peers") || env["VYRE_PEERS"] === "1" ? { peers: true } : {}),
    ...((flag(argv, "peer-name") ?? env["VYRE_PEER_NAME"])
      ? { peerName: (flag(argv, "peer-name") ?? env["VYRE_PEER_NAME"])!.slice(0, 60) }
      : {}),
    ...((flag(argv, "peer-kind") ?? env["VYRE_PEER_KIND"]) === "server" ? { peerKind: "server" as const } : {}),
    ...((flag(argv, "peer-join") ?? env["VYRE_PEER_JOIN"])
      ? { peerJoin: (flag(argv, "peer-join") ?? env["VYRE_PEER_JOIN"])!.trim() }
      : {}),
  };
}

/** Make the data directory (0700) and its log directory. */
export function ensureDirs(p: DaemonPaths): void {
  fs.mkdirSync(p.root, { recursive: true, mode: 0o700 });
  fs.mkdirSync(p.logDir, { recursive: true, mode: 0o700 });
}

/** The local admin token: VYRE_ADMIN_TOKEN, else the file, else a new random one written 0600. */
export function ensureAdminToken(p: DaemonPaths, env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env["VYRE_ADMIN_TOKEN"];
  if (fromEnv) return fromEnv;
  try {
    const t = fs.readFileSync(p.adminToken, "utf8").trim();
    if (t) return t;
  } catch {
    /* first start */
  }
  const token = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  fs.writeFileSync(p.adminToken, `${token}\n`, { mode: 0o600 });
  return token;
}

export interface DaemonInfo {
  pid: number;
  url: string;
  port: number;
  roles: Role[];
  space: string | null;
  version: string;
  startedAt: number;
}
/**
 * The second line this release leaves in vyred.pid, and keeps there after it stops. Every 1.x release replaces that file once it is up and removes it when it stops, so a folder where the line is
 * gone was opened by an older release since (upgrade-backup.ts).
 */
const OPENED_BY = "opened by vyre 2";
export function leaveWord(p: DaemonPaths, pid: number = process.pid): void {
  const word = `${pid}\n${OPENED_BY}\n`;
  if (fs.existsSync(p.pid) && fs.readFileSync(p.pid, "utf8") === word) return; // writing over a file can wait for the disk, and a start comes here three times
  fs.writeFileSync(p.pid, word);
}
export function hasWord(p: DaemonPaths): boolean {
  try {
    return fs.readFileSync(p.pid, "utf8").split("\n")[1] === OPENED_BY;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return false;
  }
}
export function writeInfo(p: DaemonPaths, info: DaemonInfo): void {
  leaveWord(p, info.pid);
  fs.writeFileSync(p.info, JSON.stringify(info));
}
export function readInfo(p: DaemonPaths): DaemonInfo | null {
  try {
    return JSON.parse(fs.readFileSync(p.info, "utf8")) as DaemonInfo;
  } catch {
    return null;
  }
}
export function clearInfo(p: DaemonPaths): void {
  if (!hasWord(p)) fs.rmSync(p.pid, { force: true });
  fs.rmSync(p.info, { force: true });
}
/** Is this pid a live process? (EPERM means it is.) */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
