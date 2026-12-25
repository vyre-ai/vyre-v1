// My own microphone in a huddle: the words go to the chat as I finish each sentence, and real words over an agent's voice stop it at once. Talk's own engine does the listening (ui/src/Composer/talk.ts).
// Everything from outside (the session, the mic, the socket, the clock) is handed in.
import { startTalk } from "../../Composer/talk.ts";
import type { TalkDeps, TalkRun, TalkSession } from "../../Composer/talk.ts";
import { isInterruption } from "../../../../lib/huddle-talk.ts";

/** Noises that are not a sentence: never posted. A "yes" or an "ok" is an answer and is posted. */
const NOISE = /^(?:(?:mm+|mhm|hm+|uh|um|ah)\b[\s.,!?]*)*$/i;
/** A speech socket that dropped is opened again this many times, then the person is told. */
const RETRIES = 3;

export interface EarsDeps extends Omit<TalkDeps, "session"> {
  session(): Promise<TalkSession & { sessionId?: string }>;
  /** A finished sentence. */
  said(text: string): void;
  /** I have started to talk over whoever is speaking. Once per sentence. */
  interrupting(): void;
  /** One plain line when agents cannot hear me. */
  deaf(line: string): void;
  /** No voice key covers me. Left out: said as a line, like any other reason. */
  needsKey?(): void;
  ended(sessionId: string): void;
}
export interface Ears {
  setMuted(on: boolean): void;
  stop(): void;
}

export function createEars(d: EarsDeps): Ears {
  let muted = false;
  let stopped = false;
  let run: TalkRun | null = null;
  let sessionId = "";
  let interrupted = false;
  let failures = 0;

  const close = (): void => {
    if (sessionId) d.ended(sessionId);
    sessionId = "";
  };
  const start = (): void => {
    run = startTalk(
      {
        ...d,
        session: async () => {
          // why it was refused (no voice key, talk off) is on the server's own error, which the screen's data layer keeps as the cause
          const s = await d.session().catch((e: unknown) => { throw (e as { cause?: unknown }).cause ?? e; });
          sessionId = s.sessionId ?? "";
          return s;
        },
        openMic: (on) => d.openMic((pcm, level) => on(muted ? new ArrayBuffer(pcm.byteLength) : pcm, muted ? 0 : level)),
      },
      {
        words: () => undefined,
        level: () => undefined,
        listening: () => { failures = 0; },
        hearing(partial) {
          if (muted || interrupted || !isInterruption(partial)) return;
          interrupted = true;
          d.interrupting();
        },
        said(text) {
          interrupted = false;
          if (!muted && !NOISE.test(text.trim())) d.said(text.trim());
        },
        ended() { close(); },
        failed(line) {
          close();
          if (stopped) return;
          if (++failures > RETRIES) d.deaf(line);
          else d.later(() => { if (!stopped) start(); }, 1000 * failures);
        },
        needsKey: () => (d.needsKey ? d.needsKey() : d.deaf("Agents can hear you once there is a voice key. An admin can add an ElevenLabs key in Console, Voice.")),
        off: (line) => d.deaf(line),
      },
      { warm: false },
    );
  };
  start();
  return {
    setMuted(on) { muted = on; },
    stop() {
      if (stopped) return;
      stopped = true;
      run?.cancel();
      close();
    },
  };
}
