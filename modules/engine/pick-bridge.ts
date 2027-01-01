// What the bridge needs around "Let Vyre pick who answers" (pick-who.ts): the question as the writer, the line that says who was picked, and holding a message while the model thinks.
import type { RouteMention } from "../../lib/route.ts";
import { localClock, readPublicTime } from "../../lib/presence.ts";
import { pickQueue, pickWho, type Picked, type PickInput, type Waiting } from "./pick-who.ts";
import type { EngineCtx } from "./projections.ts";

/** The clock where the person is, for agents that answer only inside hours. */
export async function minutesFor(now: () => number, read: PickInput["read"], person: string): Promise<number | undefined> {
  try {
    return localClock(now(), (await readPublicTime(read as never, person)).timezone ?? "UTC").minutes;
  } catch {
    return undefined; // unknown hours hold nobody back
  }
}

/** One model request run for `asker` (runtime.ts completeAsAsker, handed in: importing it here would tie the runtime and the bridge into one ring). */
export type AsAsker = (call: PickInput["read"], i: Parameters<PickInput["complete"]>[0] & { asker: string }) => Promise<{ text?: unknown }>;

/** Asks who answers, as the person who wrote. With no way to ask a model, nobody is picked. */
export function askPick(
  ctx: EngineCtx,
  read: PickInput["read"],
  clock: () => number,
  asAsker: AsAsker | undefined,
  i: Omit<PickInput, "db" | "now" | "read" | "call" | "complete" | "warn" | "minutes">,
): Promise<Picked | null | "picking"> {
  if (!asAsker) return Promise.resolve(null);
  return pickWho({
    ...i,
    db: ctx.db,
    now: ctx.now(),
    read,
    call: (cap, input) => ctx.call(cap, input),
    complete: (req) => asAsker(read, { ...req, asker: i.writer }),
    warn: (m, at) => ctx.log.warn(m, at),
    minutes: () => minutesFor(clock, read, i.writer),
  });
}

/** The quiet line from the picked agent, said before its answer. */
export const pickedLine = (actingFor: string, threadId: string, clientId: string, name: string): unknown => ({
  actingFor,
  threadId,
  body: "",
  mentions: [] as RouteMention[],
  clientId,
  blocks: [{ type: "turn_status", v: 1, data: { state: "note", text: `Vyre picked ${name} to answer` } }],
});

type Received = { skipped?: string; receivedAs?: string[] };

/** New messages, in front of the bridge's own handling: one may wait for the small model, or behind a message of the chat that does. Then it is written down, and `done` waits with it. */
export function pickArrivals(o: {
  handle: (ctx: EngineCtx, event: Waiting) => Promise<Received>;
  done: (messageId: string) => void;
  closed: () => boolean;
  warn: (message: string, attrs: Record<string, unknown>) => void;
}) {
  const picks = pickQueue<EngineCtx>({ run: o.handle, done: o.done, closed: o.closed, warn: o.warn });
  return {
    asks: picks.asks,
    sweep: picks.sweep,
    idle: picks.idle,
    async received(ctx: EngineCtx, event: Waiting): Promise<Received> {
      const later: Waiting = { name: event.name, payload: event.payload, ...(event.device ? { device: event.device } : {}), ...(event.outsider ? { outsider: true } : {}) };
      if (picks.behind(ctx, later)) return { skipped: "picking" };
      let res: Received | undefined;
      try {
        res = await o.handle(ctx, later);
        if (res.skipped === "picking") picks.hold(ctx, later);
        return res;
      } finally {
        if (res?.skipped !== "picking") o.done(String(event.payload["messageId"] ?? ""));
      }
    },
  };
}
