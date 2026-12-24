// Keys at the network edge for an agent's terminal (K4). A command that names a Vault key whose item allows hosts is not handed the value: it is handed a placeholder in its environment, and a proxy of its
// own for the length of the command, on the address the workspace's network reaches this machine at. The proxy fills the placeholder in a request to a host the item allows (sandbox/src/egress.ts) and
// passes every other connection through: agents keep the open internet and the local network (owner rulings 3 and 30 Nov), so this proxy blocks nothing but what the container could not reach itself
// (this machine's own addresses, loopback, link-local, and Docker's own networks, where other workspaces are). A program that ignores the proxy gets nothing: the placeholder works only here.
//
// One run, one proxy, one authority, one set of placeholders: all of them end with the command.
import crypto from "node:crypto";
import os from "node:os";
import { createEgressProxy } from "../../sandbox/src/egress.ts";
import { toolProxyEnv } from "../../sandbox/src/egress-policy.ts";
import type { Cidr } from "../../sandbox/src/egress-policy.ts";
import { createSecretEdge } from "../../sandbox/src/egress-secrets.ts";
import { openDoor } from "../../sandbox/src/key-helper/client.ts";
import { MAX_DOOR_MS } from "../../sandbox/src/key-helper/server.ts";
import type { EgressEvent, EgressOptions } from "../../sandbox/src/egress.ts";

/** A key a command may use without holding: the variable it is named by, the item it came from, the value (never leaves this process) and the hosts the item allows. */
export interface EdgeKey {
  env: string;
  itemId: string;
  value: string;
  hosts: readonly string[];
  paths?: readonly string[];
  methods?: readonly string[];
  places?: readonly string[];
  /** The Vault handle the value came from. */
  ref?: string;
}

export interface EdgeRun {
  /** What the command's environment gets: the placeholders, the proxy and the places a tool looks for an authority. No value. */
  env: Readonly<Record<string, string>>;
  /** Shell lines that put the authority (a public certificate) where `env` says, run in the command's own shell first. */
  setup: string;
  /** Where those files are, to be removed when the command ends. */
  dir: string;
  /** Stop the proxy and forget the values. */
  close(): Promise<void>;
}

export interface EdgeProvider {
  /** Make the proxy for one command. Throws when the workspace cannot be reached at an address this machine can listen on. */
  open(
    keys: readonly EdgeKey[],
    onEvent?: (e: EgressEvent) => void,
    context?: { threadId?: string; turnId?: string; asker?: string; ttlMs?: number },
  ): Promise<EdgeRun>;
  /** Can a proxy listen at the address the workspace reaches this machine at, now? (A Docker Desktop VM's gateway is not an address of this computer.) */
  available(): Promise<boolean>;
}

/** The pools Docker makes networks in when none is configured: 172.17.0.0/16 on to 172.31.0.0/16, and 192.168.0.0/16. */
const BUILT_IN_POOLS: readonly Cidr[] = [
  { address: "172.16.0.0", prefix: 12, family: 4 },
  { address: "192.168.0.0", prefix: 16, family: 4 },
];

/** Never had a good read from Docker: where it could have made a network is refused, which is all private space, until it answers. */
const DOCKER_DEFAULTS: readonly Cidr[] = [
  { address: "10.0.0.0", prefix: 8, family: 4 },
  { address: "172.16.0.0", prefix: 12, family: 4 },
  { address: "192.168.0.0", prefix: 16, family: 4 },
  { address: "fc00::", prefix: 7, family: 6 },
];

export class EdgeUnavailable extends Error {
  readonly code = "edge_unavailable";
  constructor(message = "This computer cannot hold a key at the network edge for this workspace.") {
    super(message);
  }
}

/** This machine's own addresses, one address each: what a command in a container must not reach through this machine. */
function ownAddresses(read: () => NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces): Cidr[] {
  const out: Cidr[] = [];
  for (const list of Object.values(read()))
    for (const i of list ?? []) {
      const v4 = i.family === "IPv4" || (i.family as unknown) === 4;
      out.push({ address: i.address, prefix: v4 ? 32 : 128, family: v4 ? 4 : 6 });
    }
  return out;
}

/** What a command's shell is given for a proxy at `address`: `env` holds the placeholders, the certificate is the proxy's own authority, public. */
function edgeShell(
  keys: Readonly<Record<string, string>>,
  address: string,
  port: number,
  pem: string,
  close: () => Promise<void>,
): EdgeRun {
  const dir = `/tmp/.vyre-edge-${crypto.randomBytes(6).toString("hex")}`;
  const ca = `${dir}/ca.pem`;
  const bundle = `${dir}/bundle.pem`;
  const env: Record<string, string> = { ...keys };
  Object.assign(env, toolProxyEnv(`http://${address}:${port}`), {
    NODE_EXTRA_CA_CERTS: ca,
    SSL_CERT_FILE: bundle,
    CURL_CA_BUNDLE: bundle,
    REQUESTS_CA_BUNDLE: bundle,
    GIT_SSL_CAINFO: bundle,
    PIP_CERT: bundle,
    npm_config_cafile: bundle,
    CARGO_HTTP_CAINFO: bundle,
    // the placeholders are not needed after the command, and nothing else in the shell is changed: these are the command's own environment
    NO_PROXY: "localhost,127.0.0.1",
    no_proxy: "localhost,127.0.0.1",
  });
  // the authority is a public certificate; the bundle is the system's roots with it added, so a host the proxy only passes through still verifies
  const setup = [
    `mkdir -p '${dir}' && chmod 700 '${dir}'`,
    `printf '%s\\n' '${pem.trim()}' > '${ca}'`,
    `cat /etc/ssl/certs/ca-certificates.crt '${ca}' > '${bundle}' 2>/dev/null || cp '${ca}' '${bundle}'`,
  ].join("\n");
  return { env, setup, dir, close };
}

/**
 * `address`: the address of this machine that the workspace's network reaches (the network's gateway), or null when there is none (a runner on another machine, a Docker Desktop VM).
 * `networks`: the subnets of Docker's own networks, which the proxy never reaches (a workspace must not reach another workspace through this machine).
 */
export function createEdgeProvider(o: {
  address: () => Promise<string | null>;
  /** Private and unique-local addresses of the local network are reached (the owner's ruling of 30 Nov): default true. False refuses them. */
  allowLan?: boolean;
  /** The one client address the proxy serves (the workspace's container). When this is given and answers null, there is no proxy: any container on the network could otherwise use it. */
  client?: () => Promise<string | null>;
  networks: () => Promise<readonly string[]>;
  /** Docker's configured address pools (base blocks): networks not yet made are made inside them. Kept from the last good read, so they are refused while Docker is silent. */
  pools?: () => Promise<readonly string[] | null>;
  lookup?: (host: string) => Promise<readonly string[]>;
  connect?: EgressOptions["connect"];
  /** The key helper's socket (a Vyre server, compose.server.yml): the keys and the proxy are held there, not here. Set when the server is installed, so it is never swapped for something weaker when a call fails. */
  helper?: string;
}): EdgeProvider {
  return {
    async available() {
      // a server with a helper always uses it: a helper that does not answer stops the command (open), it never turns into handing over the key
      if (o.helper !== undefined) return true;
      const a = await o.address().catch(() => null);
      if (a === null) return false;
      if (o.client && (await o.client().catch(() => null)) === null) return false;
      // the address is one of this machine's own (a Docker Desktop VM's gateway is not): a proxy can listen there
      return ownAddresses().some((c) => c.address === a);
    },
    async open(keys, onEvent, context) {
      const address = await o.address();
      if (address === null) throw new EdgeUnavailable();
      const clientIp = o.client ? await o.client() : undefined;
      if (clientIp === null) throw new EdgeUnavailable();
      if (o.helper !== undefined) {
        if (!clientIp) throw new EdgeUnavailable();
        const door = await openDoor(o.helper, {
          address,
          client: clientIp,
          keys: keys.map((k) => ({
            env: k.env,
            itemId: k.itemId,
            value: k.value,
            hosts: k.hosts,
            ...(k.paths ? { paths: k.paths } : {}),
            ...(k.methods ? { methods: k.methods } : {}),
            ...(k.ref ? { ref: k.ref } : {}),
          })),
          ttlMs: context?.ttlMs ?? MAX_DOOR_MS,
          ...(context ? { context } : {}),
        });
        return edgeShell(door.env, address, door.port, door.ca, async () => door.close());
      }
      const edge = createSecretEdge({
        ...(context?.asker ? { asker: context.asker } : {}),
        ...(context?.threadId ? { threadId: context.threadId } : {}),
        ...(context?.turnId ? { turnId: context.turnId } : {}),
      });
      const env: Record<string, string> = {};
      try {
        for (const k of keys)
          env[k.env] = edge.attach({
            itemId: k.itemId,
            value: k.value,
            hosts: k.hosts,
            ...(k.paths ? { paths: k.paths } : {}),
            ...(k.methods ? { methods: k.methods } : {}),
            ...(k.places ? { places: k.places } : {}),
            ...(k.ref ? { ref: k.ref } : {}),
          });
      } catch (e) {
        edge.close();
        throw e;
      }
      // read again at every admission (concurrent ones share one read): a network made after the command started is refused too. A read that fails keeps the last good list.
      let cached: Cidr[] | null = null;
      let reading: Promise<void> | null = null;
      let pools: Cidr[] = [];
      let poolsKnown = false;
      const read = async (): Promise<void> => {
        const cidrs = (list: readonly string[]): Cidr[] =>
          list.flatMap((n) => {
            const [a, p] = n.split("/");
            return a && p ? [{ address: a, prefix: Number(p), family: (a.includes(":") ? 6 : 4) as 4 | 6 }] : [];
          });
        try {
          const nets = await o.networks();
          // null: the pools did not answer. Until one read of them has answered (an empty list is an answer), the stand-in private blocks stay, even though the network list answered
          const got = o.pools ? await o.pools().catch(() => null) : [];
          if (got !== null) {
            pools = cidrs(got);
            poolsKnown = true;
          }
          // an answer of none is not that Docker makes no networks: it makes them in its built-in pools, so those stay refused
          cached = [
            ...ownAddresses(),
            ...cidrs(nets),
            ...(poolsKnown ? (pools.length > 0 ? pools : BUILT_IN_POOLS) : DOCKER_DEFAULTS),
          ];
        } catch {
          // the last good list stays, pools included; with none yet, Docker's default blocks stand in until it answers
          cached = cached ?? [...ownAddresses(), ...DOCKER_DEFAULTS];
        }
      };
      const refuse = async (): Promise<Cidr[]> => {
        reading ??= read().finally(() => {
          reading = null;
        });
        await reading;
        return cached ?? [...ownAddresses(), ...DOCKER_DEFAULTS];
      };
      const proxy = createEgressProxy({
        allow: [],
        passThrough: { refuse, allowLan: o.allowLan !== false },
        ...(clientIp ? { allowFrom: [clientIp] } : {}),
        secrets: edge,
        ...(o.lookup ? { lookup: o.lookup } : {}),
        ...(o.connect ? { connect: o.connect } : {}),
        ...(onEvent ? { onEvent } : {}),
      });
      let port: number;
      try {
        port = (await proxy.listen(0, address)).port;
      } catch {
        edge.close();
        throw new EdgeUnavailable();
      }
      return edgeShell(env, address, port, edge.ca.pem, async () => {
        edge.close();
        await proxy.close();
      });
    },
  };
}
