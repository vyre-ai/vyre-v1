// A clear "no" from a provider to a send: nothing left, so the same send may be tried again. Marked only on the call that does the sending, never on a later step: there, a repeat could send twice.
const NEVER_CONNECTED: ReadonlySet<unknown> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);
/** No connection was made, so nothing was sent. An answer that never came is not this: the other side may have done it. */
export function neverConnected(e: unknown): boolean {
  const error = e as { code?: unknown; cause?: { code?: unknown } } | null;
  return NEVER_CONNECTED.has(error?.cause?.code) || NEVER_CONNECTED.has(error?.code);
}

/** For the error a module throws when a request failed: says so when the service was never reached. */
export const unreached = (e: unknown): { details?: { reached: false } } =>
  neverConnected(e) ? { details: { reached: false } } : {};

const STATUSES: ReadonlySet<number> = new Set([400, 401, 402, 403, 404, 422, 429]);

export function saidNo(e: unknown): boolean {
  const error = (e as { error?: { code?: string; details?: { status?: unknown; reached?: unknown } } } | null)?.error;
  if (!error) return false;
  if (error.details?.reached === false) return true;
  return (
    error.code === "provider.rate_limited" ||
    error.code === "provider.auth_failed" ||
    STATUSES.has(Number(error.details?.status))
  );
}
