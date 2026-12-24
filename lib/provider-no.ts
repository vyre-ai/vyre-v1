// A clear "no" from a provider to a send: nothing left, so the same send may be tried again. Marked only on the call that does the sending, never on a later step: there, a repeat could send twice.
const STATUSES: ReadonlySet<number> = new Set([400, 401, 402, 403, 404, 422, 429]);

export function saidNo(e: unknown): boolean {
  const error = (e as { error?: { code?: string; details?: { status?: unknown } } } | null)?.error;
  if (!error) return false;
  return error.code === "provider.rate_limited" || error.code === "provider.auth_failed" || STATUSES.has(Number(error.details?.status));
}
