// The key port (team/v1/DESIGN-one-engine.md): one model step over a vendor's streaming HTTP API with an API key. The wire format is the provider adapter's
// (drivers/api/anthropic.ts, openai.ts, google.ts); this file is the call itself, moved unchanged from drivers/api/session.ts:
//   retries    429 with a short Retry-After, 5xx and network errors before the first byte, with backoff; after the first byte an error is surfaced, never replayed
//   deadlines  no first text, thinking or tool event within the first-token wait ends the step with a plain line; no bytes for idleMs after that ends it too
//   auth       the Authorizer returns the headers at the HTTP layer; the key never reaches this file's callers, and every message is scrubbed of it
import {
  FIRST_TOKEN_API_MS,
  NO_FIRST_TOKEN_CODE,
  NO_FIRST_TOKEN_LINE,
  logNoFirstToken,
} from "../../drivers/first-token.ts";
import type { NoFirstTokenLog } from "../../drivers/first-token.ts";
import { classify, plainRefusal, retryAfterMs, scrub, keyLookupFailure } from "../../drivers/api/errors.ts";
import { opencodeHeaders } from "../../drivers/api/openai.ts";
import { parseSse } from "../../drivers/api/sse.ts";
import type {
  AccountRef,
  Authorizer,
  CallRequest,
  Clock,
  Decoded,
  Fetch,
  FetchResponse,
  ProviderAdapter,
} from "../../drivers/api/types.ts";
import type { ModelPort, PortCaps, StepRequest } from "../port.ts";

export interface RetryPolicy {
  /** Retries after the first attempt. */
  max: number;
  baseMs: number;
  capMs: number;
  /** A 429 is retried only when the provider says to wait no longer than this; a longer wait is the backup key's job. */
  rateLimitWaitMs: number;
}
export const RETRY_DEFAULTS: RetryPolicy = Object.freeze({ max: 2, baseMs: 250, capMs: 4_000, rateLimitWaitMs: 2_000 });

export interface KeyPortDeps {
  adapter: ProviderAdapter;
  account: AccountRef;
  base: string;
  fetch: Fetch;
  authorize: Authorizer;
  clock: Clock;
  retry?: Partial<RetryPolicy>;
  /** No bytes for this long ends the call. Default 60 s. */
  idleMs?: number;
  /** How long a call may go without a first text, thinking or tool event (headers or not) before the step ends with a plain line. Default FIRST_TOKEN_API_MS. */
  firstTokenMs?: number;
  /** Told when a call hit the first-token deadline. Default: one line on stderr. */
  onNoFirstToken?: NoFirstTokenLog;
  random?: () => number;
}

const IDLE_MS = 60_000;

/** A key streams, keeps nothing upstream, and is steered at the step boundary. Whether it takes pictures is the provider's (ProviderAdapter.images). */
export const KEY_CAPS: PortCaps = Object.freeze({
  streams: true,
  holdsUpstream: false,
  steersInStep: false,
  images: false,
  limitMeter: false,
});

/** Wait for the next value but give up when nothing arrives for `ms`. */
async function nextWithin<T>(
  it: AsyncIterator<T>,
  ms: number,
  onIdle: () => void,
): Promise<IteratorResult<T> | "idle"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const idle = new Promise<"idle">((resolve) => {
    timer = setTimeout(() => {
      onIdle();
      resolve("idle");
    }, ms);
  });
  try {
    return await Promise.race([it.next(), idle]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createKeyPort(deps: KeyPortDeps): ModelPort {
  const policy: RetryPolicy = { ...RETRY_DEFAULTS, ...deps.retry };
  const rnd = deps.random ?? Math.random;
  let retries = 0;

  /** One provider call. Yields decoded events as they arrive; the last one is `stop`, `error`, or the end of the stream. */
  async function* call(req: CallRequest, signal: AbortSignal): AsyncGenerator<Decoded> {
    let wire = deps.adapter.request(req);
    let amended = false;
    const url = `${deps.base.replace(/\/+$/, "")}${wire.path}`;
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted) return;
      let auth: Record<string, string>;
      try {
        auth = await deps.authorize(deps.account, deps.adapter.id);
      } catch (e) {
        // a key use held for a person's approval is not a bad key: the turn says so and waits for the answer
        const held = e as { code?: unknown; taskId?: unknown };
        const failed = keyLookupFailure(e);
        if (held.code === "engine.key_held" && typeof held.taskId === "string")
          yield { type: "error", status: 403, code: failed.code, message: failed.message, taskId: held.taskId };
        else if (failed.transient && attempt < policy.max) {
          retries += 1;
          await deps.clock.sleep(Math.min(policy.capMs, policy.baseMs * 2 ** attempt) * (0.5 + rnd() / 2), signal);
          continue;
        } else yield { type: "error", status: failed.code === "provider.auth_failed" ? 401 : 0, code: failed.code, message: failed.message };
        return;
      }
      const secrets = Object.values(auth);
      const retryOrFail = async (
        status: number,
        text: string,
        res: FetchResponse | null,
        code?: string,
      ): Promise<boolean> => {
        const c = classify(status, text, code);
        const after = res ? retryAfterMs(res.headers.get("retry-after"), deps.clock.now()) : undefined;
        const okToWait = status === 429 ? after !== undefined && after <= policy.rateLimitWaitMs : true;
        if (c.retryable && attempt < policy.max && okToWait) {
          const backoff = Math.min(policy.capMs, policy.baseMs * 2 ** attempt) * (0.5 + rnd() / 2);
          retries += 1;
          await deps.clock.sleep(Math.max(after ?? 0, backoff), signal);
          return true;
        }
        return false;
      };
      // One controller per attempt: an idle stream is cut without cancelling the turn, so the retry still has a live signal.
      const att = new AbortController();
      const relay = (): void => att.abort();
      signal.addEventListener("abort", relay, { once: true });
      let res: FetchResponse;
      const waitMs = deps.firstTokenMs ?? FIRST_TOKEN_API_MS;
      const startedAt = Date.now(); // standard-ok: a real-time deadline of one network call, not a time the product records
      const deadline = startedAt + waitMs;
      const noFirstToken = (): Decoded => {
        (deps.onNoFirstToken ?? logNoFirstToken)({
          provider: deps.adapter.id,
          model: req.model,
          account: deps.account.ref,
          waitedMs: Date.now() - startedAt, // standard-ok: a real-time deadline of one network call, not a time the product records
        });
        return { type: "error", status: 0, code: NO_FIRST_TOKEN_CODE, message: NO_FIRST_TOKEN_LINE };
      };
      try {
        let waited: ReturnType<typeof setTimeout> | undefined;
        const silent = new Promise<"silent">((resolve) => {
          waited = setTimeout(() => resolve("silent"), Math.max(0, deadline - Date.now())); // standard-ok: a real-time deadline of one network call, not a time the product records
        });
        const got = deps.fetch(url, {
          method: "POST",
          headers: { ...wire.headers, ...opencodeHeaders(deps.base, req.conversation ?? req.prefixHash), ...auth },
          body: JSON.stringify(wire.body),
          signal: att.signal,
        });
        got.catch(() => undefined); // a request cut below must not surface as an unhandled rejection // standard-ok: best effort by design: what failed is already handled, the comment says how
        const first = await Promise.race([got, silent]).finally(() => {
          if (waited !== undefined) clearTimeout(waited);
        });
        if (first === "silent") {
          // the provider took the request and never answered: the connection is released and the turn says so, plainly (no retry)
          att.abort();
          signal.removeEventListener("abort", relay);
          if (signal.aborted) return;
          yield noFirstToken();
          return;
        }
        res = first;
      } catch (e) {
        signal.removeEventListener("abort", relay);
        if (signal.aborted) return;
        const message = scrub(e instanceof Error ? e.message : "network error", secrets);
        if (await retryOrFail(0, message, null)) continue;
        yield {
          type: "error",
          status: 0,
          code: "provider.unavailable",
          message: `The provider could not be reached: ${message}`,
        };
        return;
      }
      if (!res.ok) {
        signal.removeEventListener("abort", relay);
        const text = scrub((await res.text().catch(() => "")).slice(0, 2_000), secrets);
        // a refusal the provider says how to fix (openai.ts amend: reasoning_effort with function tools): the corrected request goes once, nothing having been streamed yet
        const fixed = amended ? undefined : deps.adapter.amend?.(req, wire, res.status, text);
        if (fixed) {
          wire = fixed;
          amended = true;
          continue;
        }
        if (await retryOrFail(res.status, text, res)) continue;
        const c = classify(res.status, text);
        const after =
          c.code === "provider.rate_limited"
            ? retryAfterMs(res.headers.get("retry-after"), deps.clock.now())
            : undefined;
        yield {
          type: "error",
          status: res.status,
          code: c.code,
          message:
            plainRefusal(res.status, text, {
              pictures: req.messages.some((m) => (m.role === "user" || m.role === "tool") && (m.images?.length ?? 0) > 0),
            }) ??
            `The provider answered ${res.status}: ${text.slice(0, 200)}`,
          ...(after !== undefined ? { retryAfterMs: after } : {}),
        };
        return;
      }
      if (!res.body) {
        signal.removeEventListener("abort", relay);
        yield { type: "error", status: 200, code: "provider.bad_response", message: "The provider sent no stream." };
        return;
      }

      const dec = deps.adapter.decoder();
      const it = parseSse(res.body)[Symbol.asyncIterator]();
      let got = false;
      let failed: Decoded | null = null;
      try {
        for (;;) {
          // Before the first text, thinking or tool event the first-token deadline is the only clock: pings do not count as the provider speaking and the idle limit does not apply, so a call
          // that says nothing always ends with the first-token line (decided by state, never by reading the clock again when the wait fires). After it, the idle limit is the clock.
          const wait = got ? (deps.idleMs ?? IDLE_MS) : Math.max(0, deadline - Date.now()); // standard-ok: a real-time deadline of one network call, not a time the product records
          const step = await nextWithin(it, wait, () => att.abort());
          if (step === "idle" && !got) {
            yield noFirstToken();
            return;
          }
          if (step === "idle") {
            failed = {
              type: "error",
              status: 0,
              code: "provider.unavailable",
              message: "The provider stopped answering.",
            };
            break;
          }
          if (step.done) break;
          for (const d of dec.push(step.value)) {
            if (d.type === "error") {
              failed = d;
              break;
            }
            // Usage and stop carry no content: a failure after only those can still be replayed. Content that left cannot.
            if (d.type === "text" || d.type === "thinking" || d.type === "tool_call") got = true;
            yield d;
          }
          if (failed) break;
        }
        if (!failed)
          for (const d of dec.end()) {
            if (d.type === "error") {
              failed = d;
              break;
            }
            if (d.type === "text" || d.type === "thinking" || d.type === "tool_call") got = true;
            yield d;
          }
      } catch (e) {
        if (signal.aborted && failed === null) return;
        failed = {
          type: "error",
          status: 0,
          code: "provider.unavailable",
          message: `The stream broke: ${scrub(e instanceof Error ? e.message : "read error", secrets)}`,
        };
      } finally {
        signal.removeEventListener("abort", relay);
        // The request is released whether the stream ended, the consumer stopped reading (a call held at the Gate) or the turn was cancelled.
        att.abort();
        // Not awaited: a generator stuck on a read that never ends would hold the turn; the attempt controller has already cut the connection.
        void Promise.resolve(it.return?.()).catch(() => undefined); // standard-ok: best effort by design: what failed is already handled, the comment says how
      }
      if (failed === null) return;
      if (failed.type === "error" && !got && !signal.aborted) {
        const c = classify(failed.status, failed.message, failed.code);
        if (c.retryable && attempt < policy.max) {
          retries += 1;
          await deps.clock.sleep(Math.min(policy.capMs, policy.baseMs * 2 ** attempt) * (0.5 + rnd() / 2), signal);
          continue;
        }
      }
      if (failed.type === "error") {
        const c = classify(failed.status, failed.message, failed.code);
        yield {
          ...failed,
          code: failed.code?.startsWith("provider.") ? failed.code : c.code,
          message: scrub(failed.message, secrets),
        };
      }
      return;
    }
  }

  return {
    kind: "key",
    id: deps.adapter.id,
    caps: deps.adapter.images === true ? { ...KEY_CAPS, images: true } : KEY_CAPS,
    defaultMaxOutput: deps.adapter.defaultMaxOutput,
    inputIncludesCache: deps.adapter.inputIncludesCache,
    ...(deps.adapter.defaultsModel !== undefined ? { defaultsModel: deps.adapter.defaultsModel } : {}),
    modelName: (m) => deps.adapter.modelName(m),
    step: (req: StepRequest, signal: AbortSignal) => call(req, signal),
    retries: () => retries,
  };
}
