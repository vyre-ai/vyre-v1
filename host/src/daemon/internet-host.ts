// 731: the daemon's side of "Internet address". It runs the one door (lib/internet-door.ts) the agent boxes go out through while the Space has an address set: it listens where their
// networks reach vyred, takes callers from those networks only, reads the saved address from the row and the Vault for each connection, and closes a workspace network's way to anything else.
// Only for a server where vyred is a container beside the runner: there it can join each box's private network. Elsewhere the setting refuses to be set.
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  createInternetDoor,
  parseInternetAddress,
  INTERNET_ROW_SQL,
  type InternetPort,
  type InternetProxy,
} from "../../../lib/internet-door.ts";
import { clientOnNetwork } from "../routes/site-host.ts";

export const DOOR_PORT = 3181;
const CHECK_URL = "http://api.ipify.org/";

export interface InternetHostDeps {
  db: { all(sql: string, ...a: unknown[]): unknown[] };
  /** The value of a Vault handle, read by the server itself. */
  secret(handle: string): Promise<string>;
  /** Every network an agent's box is on now. */
  agentSubnets(): string[];
  /** The networks of agent workspaces only: they are given the door and nothing else of vyred's. */
  workspaceSubnets(): string[];
  /** Make running workspaces again under the rule as it is now. */
  applyWorkspaces(): Promise<unknown>;
  /** Stop workspaces still running outside the address; how many would not stop. */
  closeWorkspaces?(): Promise<number | undefined>;
  alias: string;
  port?: number;
  /** Tests only: a proxy on loopback, and what its name resolves to. */
  resolve?: (host: string) => Promise<string[]>;
  allowed?: (ip: string) => boolean;
  log?: (level: "info" | "warn", msg: string, attrs?: Record<string, unknown>) => void;
}

export interface InternetHost extends InternetPort {
  /** The proxy address boxes are told, or null while no address is set. */
  door(): string | null;
  /** Has the Space an address set, whether or not it answers? */
  set(): boolean;
  /** Is this connection to one of vyred's other ports from a network that gets the door only? */
  blocks(local: string | undefined, remote: string | undefined): boolean;
  start(): Promise<void>;
  close(): Promise<void>;
}

export function createInternetHost(d: InternetHostDeps): InternetHost {
  const port = d.port ?? DOOR_PORT;
  let problem: string | null = null;
  const row = (): { handle: string; value_sha: string } | undefined =>
    d.db.all(INTERNET_ROW_SQL)[0] as { handle: string; value_sha: string } | undefined;
  const proxy = async (): Promise<InternetProxy | null> => {
    const r = row();
    if (!r) return null;
    const value = await d.secret(`${r.handle}.address`);
    // somebody who can edit the Vault item must not be able to send the traffic elsewhere, or to their own account
    if (sha256Hex(value) !== r.value_sha) return null;
    const read = parseInternetAddress(value);
    return "proxy" in read ? read.proxy : null;
  };
  const onState = (p: string | null): void => {
    problem = p;
  };
  const front = createInternetDoor({ proxy, onState, ...(d.allowed ? { allowed: d.allowed } : {}), ...(d.resolve ? { resolve: d.resolve } : {}) });
  front.server.on("connection", (sock) => {
    if (!row() || !clientOnNetwork(sock.localAddress, sock.remoteAddress, d.agentSubnets())) sock.destroy();
  });

  /** One page fetched through a door of its own on this machine's loopback: the same code the boxes use. */
  async function test(): Promise<{ ok: boolean; outside?: string; line: string }> {
    const one = createInternetDoor({ proxy, onState, timeoutMs: 15_000 });
    try {
      await new Promise<void>((done) => one.server.listen(0, "127.0.0.1", done));
      const at = (one.server.address() as AddressInfo).port;
      const got = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
          { host: "127.0.0.1", port: at, path: CHECK_URL, headers: { host: "api.ipify.org" }, timeout: 20_000 },
          (res) => {
            let body = "";
            res.on("data", (c) => (body = (body + c).slice(0, 400)));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
          },
        );
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", reject);
        req.end();
      });
      const outside = got.body.trim();
      if (got.status === 200 && /^[0-9a-f.:]{3,45}$/i.test(outside))
        return { ok: true, outside, line: `Working. The world sees ${outside}.` };
      return { ok: false, line: `${problem ?? "Your internet address did not answer the check"}.` };
    } catch {
      return { ok: false, line: `${problem ?? "Your internet address is not answering"}.` };
    } finally {
      await one.close();
    }
  }

  return {
    set: () => row() !== undefined,
    door: () => (row() ? `http://${d.alias}:${port}` : null),
    blocks: (local, remote) => !!row() && clientOnNetwork(local, remote, d.workspaceSubnets()),
    problem: () => problem,
    enforce: async () => (row() ? ((await d.closeWorkspaces?.()) ?? 0) : 0),
    test,
    async changed() {
      problem = null;
      front.drop();
      await d.applyWorkspaces().catch((e) => {
        d.log?.("warn", "internet_address.workspaces_not_restarted", {
          error: e instanceof Error ? e.message.slice(0, 200) : "unknown",
        });
      });
    },
    start: () =>
      new Promise<void>((done) => {
        front.server.once("error", (e) => {
          d.log?.("warn", "internet_address.door_not_listening", { port, error: e.message.slice(0, 200) });
          done();
        });
        front.server.listen(port, "0.0.0.0", () => done());
      }),
    close: () => front.close(),
  };
}
