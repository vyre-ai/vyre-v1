// What a wait on an event looks for, and how it finds it: it reads the event log on from where it was, with the eyes of whoever waits. An event they may not see is never matched, so a wait can not be used to
// learn that something happened in a chat that is closed to them.
import { asksChats } from "./chat-door.ts";
import { saveWait } from "./projections.ts";
import type { Run, RunsCtx, WaitRow } from "./projections.ts";

export interface SeenEvent {
  seq: number;
  type: string;
  at: number;
  actor: string;
  runId?: string;
  subject?: { type: string; id: string };
  payload: unknown;
}
/** The event log as one person may read it (host/src/seams/events-ports.ts). */
export interface RunEvents {
  head(): Promise<number>;
  since(
    who: { principal: string; actingFor?: string },
    after: number,
    o: { types: readonly string[]; limit: number },
  ): Promise<{ events: SeenEvent[]; next: number; head: number; more: boolean }>;
}

type On = { event?: unknown; filter?: Record<string, unknown>; run?: unknown; any?: unknown };
const PAGE = 200;
const RUN_ENDED = new Set(["run.succeeded", "run.failed", "run.stopped"]);

export function matches(on: unknown, ev: { type: string; payload: unknown }): boolean {
  const o = on as On | undefined;
  if (o && Array.isArray(o.any)) return o.any.some((one) => matches(one, ev));
  if (o && typeof o.run === "string")
    return RUN_ENDED.has(ev.type) && (ev.payload as { runId?: unknown } | null)?.runId === o.run;
  if (!o || typeof o.event !== "string") return false;
  if (o.event !== ev.type && !(o.event.endsWith(".*") && ev.type.startsWith(o.event.slice(0, -1)))) return false;
  if (o.filter && typeof o.filter === "object") {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(o.filter)) if (JSON.stringify(p[k]) !== JSON.stringify(v)) return false;
  }
  return true;
}

/** The names of the events this wait is about; none for a wait on a time or on a Run alone. */
export function eventNames(on: unknown): string[] {
  const o = on as On | undefined;
  if (o && Array.isArray(o.any)) return o.any.flatMap(eventNames);
  return typeof o?.event === "string" ? [o.event] : [];
}

/** The log keeps its answer about a chat for some seconds. Who was taken out a moment ago is not told, so the chat is asked again before a wait ends. */
async function chatOpen(ctx: RunsCtx, who: string, ev: SeenEvent): Promise<boolean> {
  const kind = who.startsWith("usr_") ? "person" : who.startsWith("agt_") ? "agent" : undefined;
  if (kind === undefined || !ctx.runChats || !asksChats({ principal: { kind, id: who }, runChats: ctx.runChats })) return true;
  const named = (ev.payload as { threadId?: unknown } | null)?.threadId;
  const ids = new Set<string>();
  if (ev.subject?.type === "thread") ids.add(ev.subject.id);
  if (typeof named === "string") ids.add(named);
  for (const id of ids) if (!(await ctx.runChats.opens({ kind, id: who }, id))) return false;
  return true;
}

/** The first event since the wait last looked that it waits for, or null. Keeps how far it read. */
export async function eventFor(ctx: RunsCtx, run: Run, w: WaitRow, head: number): Promise<SeenEvent | null> {
  const types = eventNames(w.on);
  const log = ctx.runEvents;
  if (!log || types.length === 0) return null;
  if (w.cursor === undefined) {
    saveWait(ctx.db, { ...w, cursor: head }); // made before waits read the log: it starts now
    return null;
  }
  if (head <= w.cursor) return null;
  const who = { principal: run.startedBy, ...(run.owner !== run.startedBy ? { actingFor: run.owner } : {}) };
  const page = await log.since(who, w.cursor, { types, limit: PAGE });
  const byAgent = run.startedBy.startsWith("agt_");
  for (const ev of page.events) {
    if (ev.at < w.createdAt || !matches(w.on, ev)) continue;
    if (ev.runId === run.id || (ev.payload as { runId?: unknown } | null)?.runId === run.id) continue; // its own beginning
    if (byAgent && ev.actor === run.startedBy) continue; // an agent that says "I will wait" does not wake itself
    if (await chatOpen(ctx, run.owner, ev)) return ev;
  }
  saveWait(ctx.db, { ...w, cursor: page.more ? page.next : Math.max(page.next, page.head) });
  return null;
}
