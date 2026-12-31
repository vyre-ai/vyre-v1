// Per-execution connector ports. Vault values arrive only through authorized canonical fill.
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { blockedAddress } from "./vault.ts";
import { fail } from "../routes/errors.ts";
export interface ConnectorCaller {
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string;
  trace: { traceId: string; spanId: string };
  depth: number;
  rememberVaultItem?(id: string): void;
  assertAuthorized?(): void;
  call(cap: "vault.fill", input: unknown): Promise<unknown>;
}
export interface SecretBinding {
  connector: string;
  connectionId: string;
  slot: string;
  handle: string;
}
export interface FillExecution {
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string;
  traceId: string;
  parentSpanId?: string;
  depth: number;
}
interface Filled {
  value: string;
  ref: string;
  handle: string;
  field: string;
  itemId: string;
}
export interface ConnectorRequest {
  (
    url: URL,
    options: { ips: readonly string[]; method: string; headers: Record<string, string>; body?: string },
  ): Promise<{ status: number; location?: string; link?: string; retryAfter?: string; text: string }>;
}
export interface ConnectorNetwork {
  resolve?: (host: string) => Promise<string[]>;
  request?: ConnectorRequest;
}
const request: ConnectorRequest = (url, o) =>
  new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: o.method,
        headers: { ...o.headers, host: url.host },
        servername: net.isIP(url.hostname) ? undefined : url.hostname,
        lookup: (_host: string, opts: { all?: boolean }, cb: (err: Error | null, a: unknown, f?: number) => void) => {
          const rows = o.ips.map((address) => ({ address, family: net.isIPv6(address) ? 6 : 4 }));
          if (opts?.all) cb(null, rows);
          else cb(null, rows[0]!.address, rows[0]!.family);
        },
        timeout: 15000,
      } as http.RequestOptions,
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 5 * 1024 * 1024) {
            req.destroy(new Error("response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            ...(res.headers.location ? { location: res.headers.location } : {}),
            ...(res.headers.link ? { link: String(res.headers.link) } : {}),
            ...(res.headers["retry-after"] ? { retryAfter: String(res.headers["retry-after"]) } : {}),
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(o.body);
  });
const allowed = (host: string, domains: readonly string[]) =>
  domains.some((domain) =>
    domain.startsWith("*.") ? host.endsWith(domain.slice(1)) && host.length > domain.length - 1 : host === domain,
  );
/** A key goes only to a host a person approved for it: given the Vault items a call has filled and the host it is about to reach, the line to refuse with, or null when every item may go there. */
/** One Vault item a call filled, and the binding it was filled for (which connection of which connector). */
export interface FilledKey {
  itemId: string;
  connector: string;
  connectionId: string;
}
export type KeyHostCheck = (
  keys: readonly FilledKey[],
  host: string,
  caller: ConnectorCaller,
  domains: readonly string[],
) => Promise<string | null>;
const REQUEST_DEADLINE_MS = 120_000;
/** Fills whose key the caller typed or picked, not a key somebody set an app up with. */
const NAMED_BY_CALLER: ReadonlySet<string> = new Set(["http_request", "sync_spec"]);
export function createConnectorsHost(o: {
  publicBase(): string;
  own(caller: ConnectorCaller): boolean;
  network?: ConnectorNetwork;
  keyHost?: KeyHostCheck;
  /** An address lookup or a request that has not answered by then fails as a network failure, so a call that never answers cannot hold a pass (or an apply) for ever. Default 2 min. */
  deadlineMs?: number;
}) {
  const deadlineMs = o.deadlineMs ?? REQUEST_DEADLINE_MS;
  const within = <T>(p: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no answer")), deadlineMs);
      timer.unref?.();
      p.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e: unknown) => {
          clearTimeout(timer);
          reject(e);
        },
      );
    });
  const pending = new Map<
    string,
    { caller: ConnectorCaller; binding: SecretBinding; used: boolean; value?: string; itemId?: string }
  >();
  // the Vault items each call has had filled, kept for the life of that call: keyed by the call's own context (its rememberVaultItem, which every copy of the context shares, else the context
  // object itself), so nothing is ever evicted while the call runs and nothing outlives it
  const filled = new WeakMap<object, Map<string, FilledKey>>();
  const callKey = (c: ConnectorCaller): object => (c.rememberVaultItem as object | undefined) ?? c;
  const filledAny = (c: ConnectorCaller): boolean => (filled.get(callKey(c))?.size ?? 0) > 0;
  const remember = (c: ConnectorCaller, key: FilledKey): void => {
    const k = callKey(c);
    const set = filled.get(k) ?? new Map<string, FilledKey>();
    set.set(key.itemId, key);
    filled.set(k, set);
  };
  const fillItem = async (
    caller: ConnectorCaller,
    binding: SecretBinding,
  ): Promise<{ value: string; itemId: string }> => {
    if (pending.size >= 128) throw fail("provider.rate_limited", caller.trace.traceId);
    const ref = `connector:${globalThis.crypto.randomUUID()}`;
    const entry = { caller, binding, used: false } as {
      caller: ConnectorCaller;
      binding: SecretBinding;
      used: boolean;
      value?: string;
      itemId?: string;
    };
    pending.set(ref, entry);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        caller.call("vault.fill", { handle: binding.handle, target: { kind: "http_header", ref } }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Connector fill timed out.")), 30000);
          timer.unref();
        }),
      ]);
      if (!entry.used || entry.value === undefined || !entry.itemId)
        throw new Error("The Vault did not fill this connector.");
      return { value: entry.value, itemId: entry.itemId };
    } finally {
      if (timer) clearTimeout(timer);
      pending.delete(ref);
      delete entry.value;
    }
  };
  return {
    accepts: (ref: string) => pending.has(ref),
    /** Is this fill the server opening the key a connected app was set up with? Never the HTTP step or a sample read: there the caller names the key, so it must have been given it. */
    opensForApp: (input: unknown): boolean => {
      const i = input as { handle?: unknown; target?: { kind?: unknown; ref?: unknown } } | null;
      const entry = i?.target?.kind === "http_header" ? pending.get(String(i.target.ref)) : undefined;
      return entry !== undefined && !entry.used && !NAMED_BY_CALLER.has(entry.binding.connector) && entry.binding.handle === i?.handle;
    },
    sink: (filled: Filled, execution?: FillExecution) => {
      const entry = pending.get(filled.ref);
      if (!entry || entry.used || !execution) throw new Error("Connector fill reference is unavailable.");
      const c = entry.caller;
      const [base, field] = entry.binding.handle.split(".");
      if (
        execution.space !== c.space ||
        execution.principal.kind !== c.principal.kind ||
        execution.principal.id !== c.principal.id ||
        execution.actingFor !== c.actingFor ||
        execution.traceId !== c.trace.traceId ||
        execution.parentSpanId !== c.trace.spanId ||
        execution.depth !== c.depth + 1 ||
        filled.handle.toLowerCase() !== base!.toLowerCase() ||
        (field !== undefined && filled.field !== field)
      )
        throw new Error("Connector fill context does not match.");
      entry.used = true;
      entry.value = filled.value;
      entry.itemId = filled.itemId;
      entry.caller.rememberVaultItem?.(filled.itemId);
      remember(c, {
        itemId: filled.itemId,
        connector: entry.binding.connector,
        connectionId: entry.binding.connectionId,
      });
    },
    publicBase: () => {
      const value = new URL(o.publicBase());
      if (!["http:", "https:"].includes(value.protocol) || value.username || value.password)
        throw new Error("The configured Space address is invalid.");
      return value.origin;
    },
    async fill(caller: ConnectorCaller, binding: SecretBinding): Promise<string> {
      return (await fillItem(caller, binding)).value;
    },
    /** The fill, with the id of the item the Vault actually filled (the HTTP step checks where that item may go before it sends). */
    fillItem: (caller: ConnectorCaller, binding: SecretBinding) => fillItem(caller, binding),
    async http(
      caller: ConnectorCaller,
      domains: readonly string[],
      raw: string,
      init?: { method?: string; headers?: Record<string, string>; body?: string },
    ) {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw fail("validation.bad_input", caller.trace.traceId);
      }
      const origin = url.origin;
      let method = init?.method ?? "GET",
        body = init?.body;
      const headers = { ...init?.headers };
      if (body && Buffer.byteLength(body) > 5 * 1024 * 1024) throw fail("validation.too_large", caller.trace.traceId);
      // the app took the request and sent us on to another page to read: from here a "no" is that page saying it, not the app, and the request may already be done
      let done = false;
      for (let hop = 0; hop < 5; hop++) {
        if (
          url.protocol !== "https:" ||
          url.username ||
          url.password ||
          !allowed(
            url.hostname.toLowerCase(),
            domains.map((domain) => domain.toLowerCase()),
          ) ||
          url.origin !== origin
        )
          throw fail("permission.no_grant", caller.trace.traceId, {
            message: "This connector may not reach that address.",
          });
        let ips: string[];
        try {
          ips = await within(
            Promise.resolve(
              (
                o.network?.resolve ??
                (async (host: string) => (await dns.lookup(host, { all: true })).map((row) => row.address))
              )(url.hostname),
            ),
          );
        } catch {
          throw fail("provider.network", caller.trace.traceId, {
            message: "The connector address could not be resolved.",
          });
        }
        // a request that carries a credential never reaches a private or loopback address, not even for the Space's owner: a service connector has no need of one, and the name it was published under says nothing of where it points
        const carries = filledAny(caller) || (caller as { carriesCredential?: boolean }).carriesCredential === true;
        if (!ips.length || ips.some((ip) => blockedAddress(ip, carries ? false : o.own(caller)) !== null))
          throw fail("permission.no_grant", caller.trace.traceId, {
            message: "This connector may not reach that network address.",
          });
        caller.assertAuthorized?.();
        const keys = filled.get(callKey(caller));
        if (keys && keys.size > 0) {
          if (!o.keyHost)
            throw fail("permission.no_grant", caller.trace.traceId, {
              message: "This server cannot check where a key may go, so the request was not sent.",
            });
          const refused = await o.keyHost(
            [...keys.values()],
            url.hostname.toLowerCase().replace(/\.$/, ""),
            caller,
            domains,
          );
          if (refused !== null) throw fail("permission.no_grant", caller.trace.traceId, { message: refused });
        }
        let result;
        try {
          result = await within(
            Promise.resolve(
              (o.network?.request ?? request)(url, {
                ips,
                method,
                headers,
                ...(body !== undefined ? { body } : {}),
              }),
            ),
          );
        } catch {
          throw fail("provider.network", caller.trace.traceId, { message: "The connector request failed." });
        }
        if (Buffer.byteLength(result.text) > 5 * 1024 * 1024)
          throw fail("provider.bad_response", caller.trace.traceId, {
            message: "The connector response is too large.",
          });
        if (result.status >= 300 && result.status < 400 && result.location) {
          try {
            url = new URL(result.location, url);
          } catch {
            throw fail("provider.bad_response", caller.trace.traceId, {
              message: "The connector returned an invalid redirect.",
            });
          }
          if (result.status === 303 || ([301, 302].includes(result.status) && method === "POST")) {
            done = method !== "GET" && method !== "HEAD";
            method = "GET";
            body = undefined;
          }
          continue;
        }
        // no status goes with it, so nobody reads it as a refusal that left nothing done, or signs in again and posts it once more
        if (done && result.status >= 400)
          throw fail("provider.bad_response", caller.trace.traceId, {
            message: `The app took the request, then the page it sent us on to answered ${result.status}.`,
          });
        return {
          status: result.status,
          ...(result.link ? { link: result.link } : {}),
          ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}),
          text: async () => result.text,
        };
      }
      throw fail("provider.bad_response", caller.trace.traceId, {
        message: "The connector returned too many redirects.",
      });
    },
  };
}
