// Waiting for work: an outside program that calls agents_next with wait stays on the line, and is answered the moment a job is queued for it. Nothing is held in the database meanwhile: it asks, waits here,
// and asks again. A taken job is not offered again, so one taken for a program that left (hung up, cancelled, removed) before its answer went out is given back.
import { realClock } from "../../../kernel/src/clock/index.ts";

/** How long one call waits. Claude Code and Codex are both reported to give up on a call at about 60 seconds. */
export const JOB_WAIT_MS = 45_000;
/** The most lines one sign-in, and the whole Space, holds open: past it the call answers at once, as it does without wait. */
export const MAX_LINES = 4;
export const MAX_TOTAL_LINES = 200;

interface Line {
  sessionId: string;
  agentId: string;
  callId: string | undefined;
  /** It stays on the line for a job. One that does not is here only so it can be cancelled. */
  waits: boolean;
  /** A job was queued since it last asked. */
  rang: boolean;
  /** Its time is up, or the program left. */
  over: boolean;
  /** The program hung up, took the call back or was removed: it gets no job. */
  left: boolean;
  wake: () => void;
}

export interface JobCall<T> {
  ask(): Promise<T>;
  /** The job in an answer: null when there is none, undefined when the answer is something else (a refusal). */
  job(answer: T): object | null | undefined;
  /** Asked before every further look: are the program and its person still allowed in? */
  allowed(): Promise<boolean>;
  /** Told once, when the waiting begins. */
  idle(): void;
  /** Reads what taking this job needs. What it returns takes it, and runs only when the program is still there. */
  ready(answer: T): Promise<() => void>;
  /** The program left before it had this job. */
  giveBack(answer: T): Promise<void>;
}

export interface JobLines {
  /** Ask, and with `wait` ask again each time a job is queued, until there is one, the time is up or the program is gone. "left": there was a job, and it was given back. */
  next<T>(
    who: {
      sessionId: string;
      agentId: string;
      callId: string | undefined;
      wait: boolean;
      ends: ReadonlyArray<Promise<unknown>>;
    },
    call: JobCall<T>,
  ): Promise<T | "left">;
  /** A job was queued for this agent. Answers how many lines heard it. */
  queued(agentId: string): number;
  /** The program took this call back. */
  cancel(callId: string): void;
}

export function createJobLines(waitMs: number = JOB_WAIT_MS): JobLines {
  const lines = new Set<Line>();
  const end = (l: Line): void => {
    l.over = true;
    l.wake();
  };
  const leave = (l: Line): void => {
    l.left = true;
    end(l);
  };
  return {
    async next(who, call) {
      const waiting = [...lines].filter((l) => l.waits);
      const mine = waiting.filter((l) => l.sessionId === who.sessionId).length;
      const line: Line = {
        sessionId: who.sessionId,
        agentId: who.agentId,
        callId: who.callId,
        waits: who.wait && mine < MAX_LINES && waiting.length < MAX_TOTAL_LINES,
        rang: false,
        over: false,
        left: false,
        wake: () => undefined,
      };
      // on the line before the first look, so a job queued while it looks is not missed
      lines.add(line);
      for (const gone of who.ends) void gone.then(() => leave(line));
      const timer = line.waits ? realClock.setTimer(waitMs, () => end(line)) : null;
      try {
        let answer = await call.ask();
        if (line.waits && !line.over && call.job(answer) === null) call.idle();
        while (line.waits && call.job(answer) === null) {
          if (!line.rang && !line.over) await new Promise<void>((resolve) => (line.wake = resolve));
          if (line.over) return answer;
          line.rang = false;
          // the person may have been suspended, or the sign-in ended, since the call began: its next call is refused, and this one gets nothing
          if (!(await call.allowed())) return answer;
          answer = await call.ask();
        }
        if (!call.job(answer)) return answer;
        const take = await call.ready(answer);
        if (line.left) {
          await call.giveBack(answer);
          return "left";
        }
        try {
          take();
        } catch (e) {
          await call.giveBack(answer);
          throw e;
        }
        return answer;
      } finally {
        timer?.cancel();
        lines.delete(line);
      }
    },
    queued(agentId) {
      const heard = [...lines].filter((l) => l.waits && !l.over && l.agentId === agentId);
      for (const l of heard) {
        l.rang = true;
        l.wake();
      }
      return heard.length;
    },
    cancel(callId) {
      for (const l of [...lines]) if (l.callId === callId) leave(l);
    },
  };
}
