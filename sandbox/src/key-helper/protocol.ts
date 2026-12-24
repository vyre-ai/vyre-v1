// The private line between Vyre and the key helper (server.ts): one connection is one door, lines of JSON each way. The door lives exactly as long as the connection, so a command that ends, a Vyre that
// restarts and a helper that restarts all shut it without a message.
import type { Duplex } from "node:stream";
import type { KeyUseEntry } from "../egress-ledger.ts";
import type { recordSpend } from "../egress-meter.ts";
import type { Pending } from "../egress-sweep.ts";

export type Spend = Parameters<typeof recordSpend>[0];

/** A key a command may use without holding it. */
export interface DoorKey {
  env: string;
  itemId: string;
  value: string;
  hosts: readonly string[];
  paths?: readonly string[];
  methods?: readonly string[];
  ref?: string;
}

export interface DoorRequest {
  /** The address of this server on the agent's network (its gateway): where the door listens. */
  address: string;
  /** The agent container's address on that network: the only caller served. */
  client: string;
  keys: readonly DoorKey[];
  /** The longest the door stays open. */
  ttlMs: number;
  context?: { threadId?: string; turnId?: string; asker?: string };
}

/** `shut`: the command is over. The helper shuts the door, sends what it still has to say about money, and ends the line. */
export type ToHelper = { t: "open"; req: DoorRequest } | { t: "shut" } | { t: "ack"; id: number; ok: boolean };

export type FromHelper =
  | { t: "opened"; port: number; ca: string; env: Record<string, string> }
  | { t: "refused"; why: string }
  | { t: "use"; id: number; entry: KeyUseEntry }
  | { t: "spend"; spend: Spend }
  | { t: "pending"; pending: Pending };

/** The longest line read: a request with its keys, and far more than one needs. */
const MAX_LINE = 1_048_576;

/** Read a stream as lines of JSON. A line that is too long or not JSON ends the connection. */
export function onLines(s: Duplex, f: (message: unknown) => void): void {
  let buf = "";
  s.setEncoding("utf8");
  s.on("data", (c: string) => {
    buf += c;
    for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        s.destroy();
        return;
      }
      if (message === null || typeof message !== "object") {
        s.destroy();
        return;
      }
      f(message);
    }
    if (buf.length > MAX_LINE) s.destroy();
  });
}

export const say = (s: Duplex, message: ToHelper | FromHelper): void => {
  if (!s.destroyed && s.writable) s.write(`${JSON.stringify(message)}\n`);
};
