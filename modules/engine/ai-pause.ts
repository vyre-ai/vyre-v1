// What stops every AI request of this Space, asked at the last moment: "Pause all AI". It is asked when an engine session opens, before each turn on a session that is open already, and before each further
// request of work that runs. The question is one function, so a second reason to stop (a limit that is used up) is answered in the same place.
import { AI_PAUSED } from "../../lib/words/failure.ts";
import { CLI_DRIVERS } from "./node-turns.ts";
import type { Reserve } from "../../agent/src/engine/reserve.ts";
import type { DriverEvent, EngineSession, OpenSession, SessionSpec, TurnInput } from "../../agent/src/turn-engine/types.ts";

/** Why no request may leave now: a code the wait goes by, and the words a person reads. */
export interface Stop {
  code: string;
  message: string;
}
/** Asked with whose work it is; null lets the request go. */
export type StopNow = (who: Pick<SessionSpec, "threadId" | "asker">) => Stop | null;

/** The stop of a paused Space, with the reason the person who paused it gave. */
export const pauseStop = (p: { paused: boolean; reason?: string }): Stop | null =>
  p.paused ? { code: AI_PAUSED, message: `AI is paused in this Space.${p.reason ? ` Reason: ${p.reason}` : ""}` } : null;

/** Wraps the one opener every chat, helper, step and background job passes. */
export function withStop(open: OpenSession, stop: StopNow): OpenSession {
  return async (spec) => {
    const no = stop(spec);
    if (no) throw Object.assign(new Error(no.message), { code: no.code });
    const session = await open(spec);
    // a command-line engine asks its AI again by itself after each tool: it is stopped there, when the tool it was on is done. An API session asks before each request (stopFirst)
    const cli = CLI_DRIVERS.has(spec.account?.driver ?? "");
    return Object.create(session, {
      send: {
        value: (input: TurnInput) => guarded(session, input, () => stop(spec), cli),
        writable: true,
        configurable: true,
      },
    }) as EngineSession;
  };
}

async function* guarded(session: EngineSession, input: TurnInput, stop: () => Stop | null, cli: boolean): AsyncGenerator<DriverEvent> {
  const before = stop();
  if (before) {
    yield { type: "error", ...before };
    return;
  }
  for await (const ev of session.send(input)) {
    yield ev;
    if (!cli || ev.type !== "block" || ev.kind !== "tool_result") continue;
    const no = stop();
    if (!no) continue;
    await session.cancel();
    yield { type: "error", ...no };
    return;
  }
}

/** The same question before each request of an API session, ahead of the money: what its tools answered is saved by then, so the work goes on from there. */
export function stopFirst(stop: StopNow, reserve?: Reserve): Reserve {
  return async (step) => {
    const no = stop({ threadId: step.threadId, asker: step.asker });
    if (no) return { ok: false, ...no };
    return reserve ? reserve(step) : { ok: true, settle: () => {}, release: () => {} };
  };
}
