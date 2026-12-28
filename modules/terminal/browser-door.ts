// The DevTools doorway to an agent's own Space browser for one terminal command. A listener on the workspace network's gateway serves only this workspace's container IP and forwards raw TCP to
// browserd's view port for a one-use ticket. It lives for the command only; when the command ends the listener and every socket are closed. Another agent's container, a web page, or a person without
// rights reaches nothing here.
import { createTcpDoor } from "../../sandbox/src/tcp-door.ts";
import type { BrowserDoorProvider, BrowserDoorRun } from "./impl.ts";

export interface BrowserDoorDeps {
  /** This machine's address on the workspace's network (its gateway), or null when there is none. */
  address: () => Promise<string | null>;
  /** The workspace container's IP address on that network: the only client served. */
  client: () => Promise<string | null>;
  /** One-use ticket from browserd for the profile, bound to the gateway listener's ws:// address, plus where browserd listens. */
  ticket: (a: { wsBase: string }) => Promise<{ ticket: string; address: string; port: number } | null>;
}

const IPV4 = /^(0|[1-9]\d{0,2})$/;

/** One IPv4 address as plain dotted text, or null (an IPv4-mapped address loses its prefix; IPv6 gateways are refused). */
function ipv4(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = raw.startsWith("::ffff:") ? raw.slice(7) : raw;
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  for (const p of parts) if (!IPV4.test(p) || Number(p) > 255) return null;
  return s;
}

export function createBrowserDoor(o: BrowserDoorDeps): BrowserDoorProvider {
  return {
    async open(): Promise<BrowserDoorRun | null> {
      const host = ipv4(await o.address().catch(() => null));
      const allowed = ipv4(await o.client().catch(() => null));
      if (host === null || allowed === null) return null;
      const door = createTcpDoor({ listenHost: host, allowedClient: allowed });
      const port = await door.listen();
      if (port === null) return null;
      let made: { ticket: string; address: string; port: number } | null = null;
      try {
        made = await o.ticket({ wsBase: `ws://${host}:${port}/` });
      } catch {
        // fail closed: close the listener and give the command no browser variable
        made = null;
      }
      const upstreamHost = made === null ? null : ipv4(made.address);
      if (
        made === null ||
        upstreamHost === null ||
        typeof made.ticket !== "string" ||
        made.ticket.length < 16 ||
        !Number.isInteger(made.port) ||
        made.port < 1 ||
        made.port > 65535
      ) {
        await door.close();
        return null;
      }
      door.setTarget(upstreamHost, made.port);
      return {
        env: { VYRE_BROWSER_CDP: `http://${host}:${port}/?t=${encodeURIComponent(made.ticket)}` },
        close: () => door.close(),
      };
    },
  };
}
