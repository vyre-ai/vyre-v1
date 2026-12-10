// Which of the Space's public addresses a request reached it at, so the links the Space writes for that person (an invite, a join link, the address the Console shows) are on the address they are on.
//
// The answer is a lookup, never a copy: the request's Host header is only the KEY looked up in the Space's own list (its first public address and VYRE_ALSO_ADDRESS), exactly, on an https link. A Host that is
// not on the list (a forged one, an internal name, an IP) finds nothing and the first address stands. Nothing a caller writes can name an address that is not already one of the Space's own.
// What a provider or a saved client holds (connector callbacks, webhook addresses, the MCP address, /p links, GitHub and SSO sign-in) never reads this: those stay on the first address.
import { AsyncLocalStorage } from "node:async_hooks";
import type http from "node:http";
import { clientOf } from "./proxy-trust.ts";

const reached = new AsyncLocalStorage<{ origin: string | null }>();

/** The listed address this request came in at, or null (it came in at the first address, an unlisted name, or over plain http). */
export function matchAddress(
  req: Pick<http.IncomingMessage, "headers"> & { socket: { remoteAddress?: string | undefined; encrypted?: boolean } },
  addresses: readonly string[],
): string | null {
  if (addresses.length === 0) return null;
  const host = String(req.headers["host"] ?? "")
    .trim()
    .toLowerCase();
  if (host === "" || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host)) return null;
  const hit = addresses.find((a) => a.toLowerCase() === `https://${host}`);
  return hit && clientOf(req).secure ? hit : null;
}

/** Run a request's work with the address it reached. */
export const runReachedAt = <T>(origin: string | null, fn: () => T): T => reached.run({ origin }, fn);

/** The address the request being served came in at, when it was a listed one; null for a first-address request and for work not started by a request. */
export const reachedAt = (): string | null => reached.getStore()?.origin ?? null;
