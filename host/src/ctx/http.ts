// ctx.http: egress restricted to the connector's declared domains (ARCH B2, ConnectorDef.domains). https only, exact host or a subdomain of a listed domain,
// and redirects are followed by hand so a redirect cannot leave the list. A module with no connector has an empty list: every call is refused.
import { fail } from "../routes/errors.ts";
import { neverConnected } from "../../../lib/provider-no.ts";

export interface FetchLike {
  (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string; redirect?: "manual" },
  ): Promise<{ status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;
}
export type GuardedFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; text(): Promise<string> }>;

export function hostAllowed(host: string, domains: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return domains.some((d) => {
    const x = d.toLowerCase().replace(/^\*\./, "");
    return h === x || h.endsWith(`.${x}`);
  });
}

export function guardedFetch(
  domains: readonly string[],
  traceId: string,
  doFetch: FetchLike = (u, i) => globalThis.fetch(u, i as RequestInit) as never,
): GuardedFetch {
  const check = (raw: string): URL => {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw fail("validation.bad_input", traceId, { details: { errors: ["url: not a URL"] } });
    }
    if (u.protocol !== "https:" || u.username || u.password || !hostAllowed(u.hostname, domains)) {
      throw fail("permission.no_grant", traceId, {
        message: "This module may not reach that address.",
        details: { host: u.hostname, allowed: [...domains] },
      });
    }
    return u;
  };
  return async (url, init) => {
    let u = check(url);
    let method = init?.method,
      body = init?.body,
      headers = init?.headers;
    let done = false; // sent on to another page to read after the request was taken (host/src/seams/connectors.ts)
    for (let hop = 0; hop < 5; hop++) {
      const r = await doFetch(u.toString(), {
        ...(method ? { method } : {}),
        ...(headers ? { headers } : {}),
        ...(body !== undefined ? { body } : {}),
        redirect: "manual",
      }).catch((e: unknown) => {
        // the first address may have done its part before it sent us on, so this is not "never connected" (lib/provider-no.ts)
        throw hop > 0 && neverConnected(e) ? new Error("The address we were sent on to could not be reached.") : e;
      });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
        const next = check(new URL(r.headers.get("location")!, u).toString());
        // a redirect to another host drops every header (a key rides in one): the key goes only to the host it was sent to
        if (next.hostname.toLowerCase() !== u.hostname.toLowerCase()) headers = undefined;
        u = next;
        if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === "POST")) {
          done = method !== undefined && method !== "GET" && method !== "HEAD";
          method = "GET";
          body = undefined;
        }
        continue;
      }
      if (done && r.status >= 400)
        throw new Error(`The request was taken, then the page it sent us on to answered ${r.status}.`);
      return { status: r.status, text: () => r.text() };
    }
    throw fail("provider.bad_response", traceId, { details: { why: "too many redirects" } });
  };
}
