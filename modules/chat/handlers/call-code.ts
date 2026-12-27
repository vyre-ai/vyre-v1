/** The code of a failed call, for a log line: ctx.call carries it at error.code or at code. */
export const callCode = (e: unknown): string =>
  (e as { error?: { code?: string }; code?: string } | null)?.error?.code ??
  (e as { code?: string } | null)?.code ??
  "";
