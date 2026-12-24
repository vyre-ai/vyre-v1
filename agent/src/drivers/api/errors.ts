// Provider failures as codes the engine and the accounts module understand (accounts/fallback.ts): auth and rate limits move a turn to the backup key, the rest is surfaced.
export interface ApiError {
  code: string;
  message: string;
  status: number;
  retryable: boolean;
  retryAfterMs?: number;
}

const CONTEXT =
  /context.{0,20}(length|window)|too many tokens|prompt is too long|maximum context|input.{0,20}too long/i;

/** Class of a failed call. `text` is the body the provider sent, already cut short by the caller. */
export function classify(status: number, text: string, code?: string): { code: string; retryable: boolean } {
  if (CONTEXT.test(text)) return { code: "provider.context_too_long", retryable: false };
  if (status === 401 || status === 403) return { code: "provider.auth_failed", retryable: false };
  if (status === 429 || status === 402) return { code: "provider.rate_limited", retryable: status === 429 };
  // "Overloaded" (Anthropic 529, overloaded_error) is the vendor being busy, not a limit (owner ruling, 3 Nov 2026). The session does not retry it: the engine tries the same account once
  // more, then the backup, and the chat says so.
  if (status === 529 || code === "overloaded_error") return { code: "provider.overloaded", retryable: false };
  if (status === 408 || status === 409 || status >= 500 || status === 0)
    return { code: "provider.unavailable", retryable: true };
  if (code === "rate_limit_error") return { code: "provider.rate_limited", retryable: true };
  if (code === "authentication_error" || code === "permission_error")
    return { code: "provider.auth_failed", retryable: false };
  return { code: "provider.bad_request", retryable: false };
}

/** OpenCode Go's refusal of a request without its session header (400 MissingSessionID, "Request is missing x-opencode-session"). */
const OPENCODE_SESSION_MISSING = /MissingSessionID|missing x-opencode-session/i;

/**
 * A provider refusal in plain words, when Vyre knows what it means; null for the rest, which keep "The provider answered <status>: <text>".
 */
/** A vendor turning pictures away: the model cannot read images, whatever the words. */
const PICTURES_REFUSED = /(image|vision|multi-?modal|image_url|inline_?data)[^.]{0,80}(not supported|unsupported|does not support|cannot|isn't supported|not enabled|not allowed)|(does not support|doesn't support|not support)[^.]{0,40}(image|vision)/i;

/** A vendor refusing a request whose pictures are too big (one picture, or the request as a whole): not a model that cannot see. */
const PICTURES_TOO_LARGE = /too large|too big|request_too_large|payload too large|exceeds?[^.]{0,60}(size|limit|maximum|mb|bytes)|maximum[^.]{0,30}(image|file|request) size/i;

/** `pictures`: the request carried pictures. Only then is a refusal read as being about them, and a picture too large is told apart from a model that cannot see. */
export function plainRefusal(status: number, text: string, o: { pictures?: boolean } = {}): string | null {
  if (o.pictures === true && (status === 400 || status === 413 || status === 422) && PICTURES_TOO_LARGE.test(text))
    return "The pictures in this message were too large for the model on this chat to take. Send smaller pictures, or fewer at a time, or send the message again without them.";
  if (o.pictures === true && (status === 400 || status === 422) && PICTURES_REFUSED.test(text))
    return "The model on this chat turned the pictures away: it cannot see them. Pick a model that can in the chat's model menu, or send the message again without the pictures.";
  if (status === 400 && OPENCODE_SESSION_MISSING.test(text))
    return "OpenCode Go turned the chat away because it carried no session id, which this version of Vyre should send. Update Vyre, or use another AI account until then.";
  return null;
}

/** Retry-After in seconds or as a date; undefined when absent or unreadable. */
export function retryAfterMs(header: string | null, now: number): number | undefined {
  if (!header) return undefined;
  const secs = Number(header);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** An error message never carries a header value the caller sent. `secrets` are the auth header values of this call. */
export function scrub(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const s of secrets) {
    if (s.length < 6) continue;
    out = out.split(s).join("[key]");
    // "Bearer <key>" is split on the token itself.
    const tail = s.split(/\s+/).pop() ?? "";
    if (tail.length >= 6) out = out.split(tail).join("[key]");
  }
  return out.slice(0, 300);
}

/** What a lookup of the account's key fails with when the moment is wrong, not the key: a network or store error, a wait that ran out. */
const MOMENT = /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|fetch failed|socket hang up|took too long|timed out/i;

/**
 * A failed key lookup as the turn says it. A refusal of Vyre's own (a locked Vault, a missing sign-in, an access rule) keeps its code, and a failure of the moment is a read failure that is
 * worth asking again (`transient`): the provider refused nothing, so neither marks the account. Anything else is a key that cannot be had.
 */
export function keyLookupFailure(e: unknown): { code: string; message: string; transient: boolean } {
  const x = (e ?? {}) as { code?: unknown; name?: unknown; message?: unknown };
  const message = typeof x.message === "string" ? x.message : "The account's key could not be had.";
  if (typeof x.code === "string" && /^(engine|permission)\./.test(x.code) && x.code !== "engine.account_unavailable")
    return { code: x.code, message, transient: false };
  if (x.code !== "engine.account_unavailable" && (x.name === "TimeoutError" || MOMENT.test(`${String(x.code)} ${message}`)))
    return { code: "engine.vault_unreadable", message: "The key for this account could not be read just now.", transient: true };
  return { code: "provider.auth_failed", message: "No usable key for this account.", transient: false };
}
