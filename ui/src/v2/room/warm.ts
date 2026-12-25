// While a person types, the chat's agent is made ready, so the first words come sooner. Asked once as the words start, and not again for a while: the engine stays warm that long.
import type { SurfaceCtx } from "../surface.ts";

const AGAIN_MS = 4 * 60_000;

export function createWarm(ctx: () => SurfaceCtx): (thread: string) => void {
  const asked = new Map<string, number>();
  return (thread) => {
    const now = ctx().now();
    const last = asked.get(thread);
    if (last !== undefined && now - last < AGAIN_MS) return;
    asked.set(thread, now);
    // only a head start: when it cannot be had, the message is answered all the same
    void ctx().data.act("room.warm", { thread }).catch(() => null);
  };
}
