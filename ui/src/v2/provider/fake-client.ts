// Shared by the live provider's tests: a fake client for the app's runtime (call, changes, address), and small helpers.
import { createTestClock } from "../clock.ts";
import type { LiveClient } from "./index.ts";

export const tick = (): Promise<void> => new Promise((r) => setImmediate(r));
export const clock = () => createTestClock();

export function fakeClient(): LiveClient & {
  calls: [string, unknown][];
  changes: NonNullable<LiveClient["changes"]>;
  fire(work?: boolean, now?: boolean, typed?: boolean): void;
  answers: Record<string, unknown>;
} {
  const listeners = new Set<(work?: boolean, now?: boolean, typed?: boolean) => void>();
  const c = {
    calls: [] as [string, unknown][],
    answers: { "chats.list": [{ id: 1 }] } as Record<string, unknown>,
    async call(cap: string, input: unknown) {
      c.calls.push([cap, input]);
      if (!(cap in c.answers)) throw Object.assign(new Error("not found"), { code: "not_found", traceId: "t1" });
      return c.answers[cap];
    },
    changes: {
      subscribe(l: (work?: boolean, now?: boolean, typed?: boolean) => void) {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
    } as NonNullable<LiveClient["changes"]>,
    fire(work?: boolean, now?: boolean, typed?: boolean) {
      for (const l of [...listeners]) l(work, now, typed);
    },
  };
  return c;
}
