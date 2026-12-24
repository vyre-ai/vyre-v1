// What ctx.http is for a capability that does not say it leaves the Space (K1 and K6, review of v2-door finding 3a): reads only. A capability declared outward gets every method; any other gets
// GET and HEAD with no body, so a "read" or a plain "write" cannot send anything out through the door's own client. Pure: the host passes its client and what to do on a refusal.

export type HttpClient = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; text(): Promise<string> }>;

/** The method and body of a request, as a refusal reads them. Null when it is a read. */
export function notARead(init?: { method?: string; body?: string }): string | null {
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return method;
  if (init?.body !== undefined && init.body !== "") return `${method} with a body`;
  return null;
}

/**
 * `enforce`: a request that is not a read throws what `refuse` makes. `record`: it goes through and `seen` is told, so the capabilities that still write through ctx.http can be counted
 * and fixed (each is outward and must say so) before the host turns enforcement on.
 */
export function readOnlyHttp(
  http: HttpClient,
  mode: "enforce" | "record",
  refuse: (what: string) => never,
  seen?: (what: string) => void,
): HttpClient {
  return (url, init) => {
    const what = notARead(init);
    if (what !== null) {
      if (mode === "enforce") refuse(what);
      seen?.(what);
    }
    return http(url, init);
  };
}
