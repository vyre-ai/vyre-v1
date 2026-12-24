// The key helper (design thread ra7znahb): the one place a saved key is while an agent's command uses it on a Vyre server. It runs beside Vyre as its own small service on the server's own network, listens
// for an agent only at the address where that agent's network leaves it, and puts the key into the login header of a request to the host the person allowed. Vyre opens a door for one command over a Unix
// socket only the two can reach; the key is kept in memory, and the door and everything open through it end when that connection ends or its longest time is over.
import { realClock } from "../../../kernel/src/clock/index.ts";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { createEgressProxy } from "../egress.ts";
import type { EgressOptions, EgressProxy } from "../egress.ts";
import { inCidr } from "../egress-policy.ts";
import type { Cidr } from "../egress-policy.ts";
import { createSecretEdge } from "../egress-secrets.ts";
import type { SecretEdge } from "../egress-secrets.ts";
import { onLines, say } from "./protocol.ts";
import type { DoorRequest, ToHelper } from "./protocol.ts";

/** The headers a key is put into: the ones a service reads a login from. A header it might save or show back, the address and the body are never touched. */
export const LOGIN_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "x-api-key",
  "api-key",
  "x-auth-token",
  "private-token",
  "x-goog-api-key",
  "xi-api-key",
  "x-shopify-access-token",
  "apikey",
  "x-access-token",
  "x-token",
  "dd-api-key",
  "x-figma-token",
  "circle-token",
]);

/** The longest a door stays open, whatever it was asked for. */
export const MAX_DOOR_MS = 60 * 60_000;
const MAX_DOORS = 64;
const ACK_MS = 10_000;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** Docker's own network cards on this machine: the agents' networks and their neighbours. */
const AGENT_NET = /^(docker0|br-[0-9a-f]+)$/;
const CONTAINER_NET = /^(docker|br-|veth)/;

export interface KeyHelperOptions {
  /** The Unix socket Vyre talks to. */
  listen: string;
  /** This machine's network cards. Default: the system's. */
  interfaces?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  /** What the kernel holds as this machine's addresses. Default: /proc/net. */
  kernel?: () => KernelTables;
  lookup?: (host: string) => Promise<readonly string[]>;
  connect?: EgressOptions["connect"];
  maxDoorMs?: number;
}

export interface KeyHelper {
  listening: Promise<void>;
  close(): Promise<void>;
  doors(): number;
}

const v4 = (i: os.NetworkInterfaceInfo): boolean => i.family === "IPv4" || (i.family as unknown) === 4;
const cidrOf = (i: os.NetworkInterfaceInfo): Cidr | null => {
  const [address, prefix] = (i.cidr ?? "").split("/");
  return address && prefix ? { address, prefix: Number(prefix), family: v4(i) ? 4 : 6 } : null;
};

/** The text of /proc/net/fib_trie and /proc/net/if_inet6. */
export type KernelTables = { fib: string; inet6: string };

function kernelTables(): KernelTables {
  // only Linux has them, and the helper only runs there; a read that fails refuses the connection
  if (process.platform !== "linux") return { fib: "", inet6: "" };
  const inet6 = fs.existsSync("/proc/net/if_inet6") ? fs.readFileSync("/proc/net/if_inet6", "utf8") : "";
  return { fib: fs.readFileSync("/proc/net/fib_trie", "utf8"), inet6 };
}

/** Every address the kernel answers on as itself. The card list leaves out a card that is not running (the network of agents that are all asleep), and Linux answers there all the same. */
function localAddresses({ fib, inet6 }: KernelTables): Cidr[] {
  const out: Cidr[] = [];
  let address = "";
  for (const line of fib.split("\n")) {
    const leaf = /\|-- (\S+)/.exec(line);
    if (leaf) address = leaf[1] as string;
    else if (line.includes("/32 host LOCAL") && address) out.push({ address, prefix: 32, family: 4 });
  }
  for (const line of inet6.split("\n")) {
    const hex = /^[0-9a-f]{32}(?= )/.exec(line)?.[0];
    if (hex) out.push({ address: (hex.match(/.{4}/g) as string[]).join(":"), prefix: 128, family: 6 });
  }
  return out;
}

/** What a command reaches nothing of through the helper: every address of this server, and every container network on it (other agents, Vyre). The local network and the internet stay open. */
function refused(read: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>, kernel: () => KernelTables): Cidr[] {
  const out: Cidr[] = localAddresses(kernel());
  for (const [name, list] of Object.entries(read()))
    for (const i of list ?? []) {
      out.push({ address: i.address, prefix: v4(i) ? 32 : 128, family: v4(i) ? 4 : 6 });
      const net_ = CONTAINER_NET.test(name) ? cidrOf(i) : null;
      if (net_) out.push(net_);
    }
  return out;
}

/** Why this door may not be opened, or null. It listens on an agent network's gateway and nowhere else, for one address on that same network. */
function unfit(req: DoorRequest, read: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>): string | null {
  if (typeof req?.address !== "string" || typeof req.client !== "string") return "the request is not complete";
  if (!Array.isArray(req.keys) || req.keys.length === 0 || !(req.ttlMs > 0)) return "the request is not complete";
  if (req.keys.some((k) => !ENV_NAME.test(k?.env ?? "") || typeof k.value !== "string" || !Array.isArray(k.hosts)))
    return "a key is not complete";
  for (const [name, list] of Object.entries(read())) {
    if (!AGENT_NET.test(name)) continue;
    const gateway = (list ?? []).find((i) => v4(i) && i.address === req.address);
    const range = gateway ? cidrOf(gateway) : null;
    if (!range) continue;
    if (net.isIPv4(req.client) && req.client !== req.address && inCidr(req.client, range)) return null;
    return "that caller is not on that network";
  }
  return "that address is not an agent network of this server";
}

/** End a door and its line in that order: what is cut as the door shuts is priced a turn or two after the proxy says it is closed, and is still to be said. */
const finish = (line: net.Socket, shut: () => Promise<void>): Promise<void> =>
  shut().then(() => void setImmediate(() => setImmediate(() => line.end())));

export function createKeyHelper(o: KeyHelperOptions): KeyHelper {
  const read = o.interfaces ?? os.networkInterfaces;
  const kernel = o.kernel ?? kernelTables;
  const longest = Math.min(o.maxDoorMs ?? MAX_DOOR_MS, MAX_DOOR_MS);
  const lines = new Set<net.Socket>();
  let doors = 0;

  async function door(
    line: net.Socket,
    req: DoorRequest,
    acks: Map<number, (ok: boolean) => void>,
    onShut: (f: () => Promise<void>) => void,
  ): Promise<void> {
    const why = unfit(req, read);
    if (why !== null) throw new Error(why);
    const edge: SecretEdge = createSecretEdge({ ...(req.context ?? {}), onlyHeaders: LOGIN_HEADERS });
    let proxy: EgressProxy | null = null;
    let next = 0;
    let closed: Promise<void> | null = null;
    const shut = (): Promise<void> => {
      edge.close();
      for (const done of acks.values()) done(false);
      return (closed ??= proxy?.close() ?? Promise.resolve());
    };
    try {
      const env: Record<string, string> = {};
      // no places: a key stands in a header or nowhere
      for (const k of req.keys)
        env[k.env] = edge.attach({
          itemId: k.itemId,
          value: k.value,
          hosts: k.hosts,
          ...(k.paths ? { paths: k.paths } : {}),
          ...(k.methods ? { methods: k.methods } : {}),
          ...(k.ref ? { ref: k.ref } : {}),
        });
      const pem = edge.ca.pem;
      proxy = createEgressProxy({
        allow: [],
        passThrough: { refuse: () => refused(read, kernel), allowLan: true },
        allowFrom: [req.client],
        secrets: edge,
        ...(o.lookup ? { lookup: o.lookup } : {}),
        ...(o.connect ? { connect: o.connect } : {}),
        records: {
          // the use is written down by Vyre before the key goes out; no answer is a no
          use: (entry) =>
            new Promise<void>((resolve, reject) => {
              const id = ++next;
              const timer = realClock.setTimer(ACK_MS, () => done(false));
              const done = (ok: boolean): void => {
                timer.cancel();
                acks.delete(id);
                if (ok) resolve();
                else reject(new Error("the use of the key was not recorded"));
              };
              acks.set(id, done);
              say(line, { t: "use", id, entry });
            }),
          spend: (spend) => {
            say(line, { t: "spend", spend });
            return Promise.resolve();
          },
          pending: (pending) => say(line, { t: "pending", pending }),
        },
      });
      const { port } = await proxy.listen(0, req.address);
      if (line.destroyed) return void shut();
      const timer = realClock.setTimer(Math.min(req.ttlMs, longest), () => void finish(line, shut));
      line.once("close", () => {
        timer.cancel();
        void shut();
      });
      onShut(shut);
      say(line, { t: "opened", port, ca: pem, env });
    } catch (e) {
      void shut();
      throw e;
    }
  }

  const server = net.createServer((line) => {
    lines.add(line);
    line.on("error", () => line.destroy());
    const acks = new Map<number, (ok: boolean) => void>();
    let asked = false;
    let shutDoor: (() => Promise<void>) | null = null;
    let counted = false;
    line.once("close", () => {
      lines.delete(line);
      if (counted) doors--;
    });
    onLines(line, (raw) => {
      const m = raw as ToHelper;
      if (m.t === "ack") return acks.get(m.id)?.(m.ok === true);
      if (m.t === "shut" && shutDoor) return void finish(line, shutDoor);
      if (m.t !== "open" || asked) return void line.destroy();
      asked = true;
      const refuse = (why: string): void => {
        say(line, { t: "refused", why });
        line.end();
      };
      if (doors >= MAX_DOORS) return refuse("too many commands hold a key at once");
      counted = true;
      doors++;
      door(line, m.req, acks, (f) => (shutDoor = f)).catch((e: unknown) => {
        // the reason is one of ours or the edge's own words about a host: never a value
        refuse(e instanceof Error ? e.message : "the door could not be opened");
      });
    });
  });

  return {
    listening: new Promise<void>((resolve, reject) => {
      fs.rmSync(o.listen, { force: true });
      server.once("error", reject);
      server.listen(o.listen, () => {
        // Vyre and the helper run as one user; nobody else on the volume talks to it
        fs.chmodSync(o.listen, 0o600);
        resolve();
      });
    }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const l of lines) l.destroy();
        server.close(() => resolve());
      }),
    doors: () => doors,
  };
}
