// Read aloud in chat: one message at a time, one sentence at a time. A sentence is asked for only when the one before is playing, so Stop stops the paying too.
import { frames, fromBase64, toBase64 } from "../../../lib/speech.ts";
import type { AudioOut } from "./huddle/media.ts";

export interface Said { threadId: string; messageId: string; seq: number }
export interface Part { part: number; parts: number; audio: string; cut: boolean }

export interface ReaderDeps {
  /** talk.read_aloud. */
  part(input: Said & { part: number }): Promise<Part>;
  out: AudioOut;
  later(ms: number, fn: () => void): unknown;
  /** What is being read now changed. */
  changed(messageId: string | undefined): void;
  /** Why it could not be read, in the server's own words. */
  failed(sentence: string): void;
}

export interface Reader {
  /** Reads this message. Pressed again while it is being read, it stops. */
  press(message: Said): void;
  stop(): void;
}

const WHO = "read-aloud";
const WAIT_MS = 200;

export function createReader(d: ReaderDeps): Reader {
  let now: string | undefined;
  let turn = 0;
  const set = (id: string | undefined): void => { now = id; d.changed(id); };
  const stop = (): void => {
    if (now === undefined) return;
    turn++;
    d.out.cut(WHO);
    set(undefined);
  };
  async function read(message: Said, mine: number): Promise<void> {
    const until = (most: number): Promise<void> =>
      new Promise((done) => {
        const look = (): void => { if (mine !== turn || d.out.playing() <= most) done(); else d.later(WAIT_MS, look); };
        look();
      });
    let seq = 0;
    for (let part = 0, parts = 1; part < parts; part++) {
      const r = await d.part({ ...message, part });
      if (mine !== turn) return;
      parts = r.parts;
      const sound = frames(fromBase64(r.audio));
      for (const f of sound) d.out.play({ who: WHO, requestId: `${WHO}:${mine}`, seq: seq++, pcm: toBase64(f) });
      // the next sentence is bought when only the end of this one is left
      await until(10);
      if (mine !== turn) return;
    }
    await until(0);
    if (mine === turn) set(undefined);
  }
  return {
    press(message) {
      const again = now === message.messageId;
      stop();
      if (again) return;
      const mine = ++turn;
      set(message.messageId);
      void read(message, mine).catch((e: unknown) => {
        if (mine !== turn) return;
        stop();
        const why = (e as { sentence?: unknown }).sentence;
        d.failed(typeof why === "string" ? why : "That could not be read aloud.");
      });
    },
    stop,
  };
}
