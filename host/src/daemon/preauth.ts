// Who an unauthenticated call is for rate limits and audit (gateway preAuth): not a person, an `actor` principal named by where the call came from (act_anon_<16 hex of the sha256 of the address>, act_pending_...). It is never a service: gate, tasks, runs, home, notifications and scheduler-api trust a service outright, and a signed-out caller must pass none of those checks, even through a nested call. The event log takes actor ids of the usr_, agt_, act_ and svc_ kinds. invoke skips authorize for these calls and rate-limits on
// `${principal.id}:${cap}`, so one shared id would make every signed-out caller on earth share a single bucket for sign_in; a per-source id gives each address its own. The address is the socket's
// (http.ts writes it into x-vyre-remote after copying the client's headers, so a client cannot set it); behind a proxy the server trusts (a loopback socket, or a hop named in VYRE_TRUSTED_PROXIES) the right-most untrusted x-forwarded-for entry is the client: see proxy-trust.ts.
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import type { SessionInfo } from "../gateway.ts";
import { clientFrom, clientOf, isLoopbackIp, networkOf } from "./proxy-trust.ts";

/** The address a pre-auth call came from, as best the host can tell: the socket's peer, or, from a peer this server trusts (proxy-trust.ts), the caller that peer vouches for. */
export function sourceOf(headers: Readonly<Record<string, string | undefined>>): string {
  return clientFrom(headers["x-vyre-remote"], headers).address;
}

/** The same for a request, for the routes that see the socket themselves. */
export function sourceOfReq(req: Parameters<typeof clientOf>[0]): string {
  return clientOf(req).address;
}

/** Who a signed-out caller is counted as: their network, this computer, or, when the relay did not say where they are, the relay. A caller through the relay is never this computer. */
export function bucketOf(headers: Readonly<Record<string, string | string[] | undefined>>, address: string): string {
  const who = isLoopbackIp(address) ? (headers["x-vyre-via"] === "relay" ? "relay" : "127.0.0.1") : networkOf(address);
  return sha256Hex(who).slice(0, 16);
}

export function preAuthSession(
  space: string,
  caller: "anonymous" | "pending",
  headers: Readonly<Record<string, string | undefined>>,
): SessionInfo {
  return {
    space,
    principal: {
      kind: "actor",
      id: `act_${caller === "anonymous" ? "anon" : "pending"}_${bucketOf(headers, sourceOf(headers))}`,
    },
  };
}
