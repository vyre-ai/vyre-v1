// What agents write back during a huddle is asked to be read aloud, one reply at a time, after whatever is playing has ended. The server decides whether it is read (once, and only an agent in the room).
import type { Line } from "./queries.ts";

export interface ReplyDeps {
  read(messageId: string): Promise<unknown>;
  playing(): number;
  later(ms: number, fn: () => void): unknown;
}
export function createReplies(d: ReplyDeps): { see(lines: readonly Line[]): void; current(): string | null; stop(): void } {
  const seen = new Set<string>();
  const queue: string[] = [];
  let primed = false;
  let busy = false;
  let stopped = false;
  let reading: string | null = null;
  const next = (): void => {
    if (busy || stopped || queue.length === 0) return;
    if (d.playing() > 0) { busy = true; d.later(300, () => { busy = false; next(); }); return; }
    busy = true;
    // a refusal is not retried: the reply is on the screen either way
    reading = queue.shift()!;
    void d.read(reading).then(undefined, () => undefined).then(() => { busy = false; next(); });
  };
  return {
    see(lines) {
      for (const l of lines) {
        if (!l.id || seen.has(l.id)) continue;
        seen.add(l.id);
        // what was already there when I joined is history, never read out
        if (primed && l.agent) queue.push(l.id);
      }
      primed = true;
      next();
    },
    current: () => reading,
    stop() { stopped = true; queue.length = 0; },
  };
}
