// The one way a rule reads: as the person who wrote it, asked by the host as a call of that person's own (hostSeams.setWatchdogHost, wired in host/src/daemon/daemon.ts).
// Never ctx.call: the clock is the server itself, so a rule would tell its writer numbers they may not see.
import type { WatchdogCtx } from "./projections.ts";

export interface WatchdogHost {
  readAs(ctx: Pick<WatchdogCtx, "space" | "trace">, who: { person: string }, cap: string, input: unknown): Promise<unknown>;
}
export type Read = (cap: string, input: unknown) => Promise<unknown>;

let host: WatchdogHost | null = null;
export function setWatchdogHost(h: WatchdogHost | null): void {
  host = h;
}
/** How this person's rules read, or nothing when the host gave no way: then nothing is read. */
export function readerFor(ctx: Pick<WatchdogCtx, "space" | "trace">, person: string): Read | undefined {
  const h = host;
  return h ? (cap, input) => h.readAs(ctx, { person }, cap, input) : undefined;
}
