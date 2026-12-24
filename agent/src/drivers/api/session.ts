// One API engine session (ARCH 6.2, 6.6): the engine's loop (agent/src/engine/loop.ts) over a key port (agent/src/engine/ports/key.ts). The loop and the HTTP call used to live here
// together; they were cut apart for the one engine (team/v1/DESIGN-one-engine.md, slice 1) with no change in behaviour. This file keeps the names the drivers and tests import.
import { createLoopSession } from "../../engine/loop.ts";
import type { LoopSession, SessionContext } from "../../engine/loop.ts";
import { createKeyPort } from "../../engine/ports/key.ts";
import type { RetryPolicy } from "../../engine/ports/key.ts";
import type { Reserve } from "../../engine/reserve.ts";
import type { SessionStore } from "../../engine/store.ts";
import type { NoFirstTokenLog } from "../first-token.ts";
import type { SessionSpec, TurnInput } from "../../turn-engine/types.ts";
import type { Summarize } from "./messages.ts";
import type { AccountRef, Authorizer, Clock, Fetch, ProviderAdapter } from "./types.ts";

export { conversationId, NO_MODEL_LINE } from "../../engine/loop.ts";
export type { SessionContext, SessionStats } from "../../engine/loop.ts";
export { RETRY_DEFAULTS } from "../../engine/ports/key.ts";
export type { RetryPolicy } from "../../engine/ports/key.ts";

export interface SessionDeps {
  adapter: ProviderAdapter;
  account: AccountRef;
  base: string;
  fetch: Fetch;
  authorize: Authorizer;
  clock: Clock;
  context(spec: SessionSpec, input: TurnInput): SessionContext | Promise<SessionContext>;
  summarize?: Summarize;
  retry?: Partial<RetryPolicy>;
  /** No bytes for this long ends the call. Default 60 s. */
  idleMs?: number;
  /** How long a call may go without a first text, thinking or tool event (headers or not) before the turn ends with a plain line. Default FIRST_TOKEN_API_MS. */
  firstTokenMs?: number;
  /** Told when a call hit the first-token deadline. Default: one line on stderr. */
  onNoFirstToken?: NoFirstTokenLog;
  random?: () => number;
  /** Where the session keeps its log between sends and restarts (agent/src/engine/store.ts). Absent: built from the chat on every send. */
  store?: SessionStore;
  /** Holds money for each model step (agent/src/engine/reserve.ts). Absent: nothing is held. */
  reserve?: Reserve;
}

export type ApiSession = LoopSession;

export function createApiSession(deps: SessionDeps, spec: SessionSpec): ApiSession {
  const port = createKeyPort({
    adapter: deps.adapter,
    account: deps.account,
    base: deps.base,
    fetch: deps.fetch,
    authorize: deps.authorize,
    clock: deps.clock,
    ...(deps.retry ? { retry: deps.retry } : {}),
    ...(deps.idleMs !== undefined ? { idleMs: deps.idleMs } : {}),
    ...(deps.firstTokenMs !== undefined ? { firstTokenMs: deps.firstTokenMs } : {}),
    ...(deps.onNoFirstToken ? { onNoFirstToken: deps.onNoFirstToken } : {}),
    ...(deps.random ? { random: deps.random } : {}),
  });
  return createLoopSession(
    port,
    {
      context: deps.context,
      ...(deps.summarize ? { summarize: deps.summarize } : {}),
      ...(deps.store ? { store: deps.store } : {}),
      ...(deps.reserve ? { reserve: deps.reserve } : {}),
      now: () => deps.clock.now(),
    },
    spec,
  );
}
