// Building VyreError values for the gateway and the invoke pipeline (ARCH 4.8). One place maps a code to its HTTP status, retry flag and next steps, and a kernel decision to a permission.* code.
import { ERROR_CODES, ERROR_CODE_SET, VyreErr, NEXT_LABEL } from "../../../packages/contracts/src/errors.ts";
import { FolderNotShared } from "../../../lib/space-folder.ts";
import type { ErrorCode, NextStep, VyreError } from "../../../packages/contracts/src/types.ts";

export { VyreErr };
const BY_CODE = new Map(ERROR_CODES.map((d) => [d.code, d]));

export interface ErrOpts {
  message?: string;
  details?: Record<string, unknown>;
  next?: NextStep[];
  cause?: VyreError["cause"];
}

/** The next steps the catalogue gives a code, so no error reaches a person without one. */
const stepsOf = (code: string): NextStep[] =>
  (BY_CODE.get(code as ErrorCode) ?? BY_CODE.get("internal.unexpected")!).next.map((kind) => ({ kind, label: NEXT_LABEL[kind] }));
const withSteps = (error: VyreError, traceId: string): VyreError => ({ ...error, traceId, next: error.next?.length ? error.next : stepsOf(error.code) });

export function makeError(code: ErrorCode, traceId: string, o: ErrOpts = {}): VyreError {
  const def = BY_CODE.get(code) ?? BY_CODE.get("internal.unexpected")!;
  const err: VyreError = {
    code: def.code,
    message: o.message ?? def.what,
    retryable: def.retryable,
    traceId,
    next: o.next?.length ? o.next : stepsOf(def.code),
  };
  if (o.details) err.details = o.details;
  if (o.cause) err.cause = o.cause;
  return err;
}

export const httpOf = (code: string): number => BY_CODE.get(code as ErrorCode)?.http ?? 500;
export const isKnownCode = (code: string): code is ErrorCode => ERROR_CODE_SET.has(code);

/** The error a call ends with; carries the shaped error and its status. */
export class HostError extends Error {
  error: VyreError;
  http: number;
  constructor(error: VyreError) {
    super(error.message);
    this.name = "HostError";
    this.error = error;
    this.http = httpOf(error.code);
  }
}
export const fail = (code: ErrorCode, traceId: string, o?: ErrOpts): HostError =>
  new HostError(makeError(code, traceId, o));

/**
 * The reason a consumer gives when the service it hands work to is stopping (internal.unavailable, details.reason): the event is not consumed and not failed. The hook runner keeps its cursor on it,
 * does not count it as a try (MAX_TRIES ends in a skip), and the next start delivers it again.
 */
export const KEPT_FOR_RESTART = "kept_for_restart";
export const keptForRestart = (
  traceId: string,
  message = "The server is stopping, so this event is kept and delivered again when the server is back.",
): HostError => fail("internal.unavailable", traceId, { message, details: { reason: KEPT_FOR_RESTART } });
/** A kept event, whether it reached the caller as the HostError a handler threw or as the shaped error the invoke pipeline threw again. */
export const isKeptForRestart = (e: unknown): boolean =>
  (e as { error?: { details?: { reason?: unknown } } } | null)?.error?.details?.reason === KEPT_FOR_RESTART;

/** Kernel reason codes (ARCH 4.5.1) to error codes. `not_found` hides existence: permission.not_found, not validation.not_found. */
const REASON: Record<string, ErrorCode> = {
  no_grant: "permission.no_grant",
  expired: "permission.expired",
  revoked: "permission.revoked",
  not_contained: "permission.not_contained",
  role_lacks_permission: "permission.role_lacks_permission",
  above_clearance: "permission.above_clearance",
  on_hold: "permission.on_hold",
  suspended: "permission.suspended",
  provider_label: "permission.provider_label",
  limit: "permission.limit",
  needs_approval: "permission.needs_approval",
  not_found: "permission.not_found",
  agent_needs_actor: "permission.no_grant",
  not_a_member: "auth.unauthenticated",
  wrong_space: "permission.no_grant",
  bad_input: "validation.bad_input",
  unknown_action: "validation.unknown_capability",
};
export const codeForReason = (reason: string): ErrorCode => REASON[reason] ?? "permission.no_grant";

// Two codes carry the reason a child Run failed, which can be a provider's words: the engine writes "<who> did not finish: <reason>", so only the part before the first ": " is kept. The reason stays on the child Run.
// run.stopped keeps the words the author wrote in their own Stop step.
const BEFORE_REASON = new Set(["run.branch_failed", "run.loop_failed"]);
function safeWords(code: string, message: string): string {
  if (!BEFORE_REASON.has(code)) return message;
  const at = message.indexOf(": ");
  return at === -1 ? message : `${message.slice(0, at)}.`;
}

/** A step failure the engine already named (`run.loop_too_large`, `run.branch_failed`). Words the engine wrote itself stay; see safeWords for the two that carry a child Run's reason. */
function runFailure(e: unknown, traceId: string): VyreError | undefined {
  const shaped = (e as { error?: { code?: unknown; message?: unknown; retryable?: unknown } } | null)?.error;
  if (!shaped || typeof shaped.code !== "string" || !/^run\.[a-z0-9_]+$/.test(shaped.code)) return undefined;
  if (
    typeof shaped.message !== "string" ||
    shaped.message.length === 0 ||
    shaped.message.length > 400 ||
    /[\r\n]/.test(shaped.message)
  )
    return undefined;
  return {
    code: shaped.code as ErrorCode,
    message: safeWords(shaped.code, shaped.message),
    retryable: shaped.retryable === true,
    traceId,
    next: [{ kind: "report", label: "Report a problem" }],
  };
}

/** Anything a handler throws becomes a shaped error. VyreErr and HostError pass through (with this call's trace id); a named run failure keeps its words; the rest is internal.unexpected and never leaks its message. */
export function toVyreError(e: unknown, traceId: string): { error: VyreError; unexpected: boolean } {
  if (e instanceof HostError) return { error: withSteps(e.error, traceId), unexpected: false };
  if (e instanceof VyreErr) return { error: withSteps(e.error, traceId), unexpected: false };
  if (e instanceof FolderNotShared) return { error: makeError(e.code, traceId, { message: e.message }), unexpected: false };
  const named = runFailure(e, traceId);
  if (named) return { error: named, unexpected: false };
  return {
    error: makeError("internal.unexpected", traceId, {
      message: "Something went wrong on our side.",
      details: { traceId },
    }),
    unexpected: true,
  };
}
