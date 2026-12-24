// agents: which times of a routine were started, and which may still be. The wake goes on the moment it makes a fire, so the routine's next time can be past a fire that has not started its Run yet
// (the server stopped in between). This remembers what this server itself moved the time past, so such a fire still starts, and one that an older build started, or the person took away, does not.
import { meta, routineBy, setMeta } from "./projections.ts";
import type { AgentsCtx } from "./projections.ts";

type Db = AgentsCtx["db"];
interface Started {
  due: string;
  runId: string;
}
/** What a start was asked with. The same key is only answered for the same words, so a second try asks with these, whatever the routine is called by then. */
interface Asked {
  due: string;
  owner: string;
  name: string;
  key: string;
}
/** `asked` are the starts that were begun and not yet noted as started. `due` and `runId` are the last start, as every version writes them. `earlier` are the ones before it. `next` is the time this server last wrote into the row; the times from `from` on, up to it, may still be open. */
interface Fired extends Partial<Started> {
  earlier?: Started[];
  asked?: Asked[];
  next?: number;
  from?: number;
}
/** A fire ends after three tries, so only the last few starts can be asked for again. */
const KEEP = 20;

export const firedKey = (routineId: string): string => `routine-fired:${routineId}`;
const read = (db: Db, routineId: string): Fired => JSON.parse(meta(db, firedKey(routineId)) ?? "{}") as Fired;
const starts = (f: Fired): Started[] => [
  ...(f.earlier ?? []),
  ...(f.due !== undefined && f.runId !== undefined ? [{ due: f.due, runId: f.runId }] : []),
];

/** The Run this time was started with, if it was. */
export const startedAs = (db: Db, routineId: string, due: string): string | undefined =>
  starts(read(db, routineId)).find((s) => s.due === due)?.runId;

/** How to ask for the Run of this time: as it was asked before, if it was. Somebody who took the routine over since gets a start of their own, never one in the name of the owner before them. */
export function askFor(db: Db, r: { id: string; ownerId: string; title: string }, due: string): Asked {
  const f = read(db, r.id);
  const before = (f.asked ?? []).filter((a) => a.due === due);
  const mine = before.find((a) => a.owner === r.ownerId);
  if (mine) return mine;
  const key = `routine:${r.id}:${due}${before.length > 0 ? `:${r.ownerId}` : ""}`;
  const now: Asked = { due, owner: r.ownerId, name: r.title, key };
  setMeta(db, firedKey(r.id), JSON.stringify({ ...f, asked: [...(f.asked ?? []), now].slice(-KEEP) }));
  return now;
}

/** The routine's time is past this one, and it was not this server that moved it: whoever did has dealt with it. */
export function isPast(db: Db, routineId: string, due: number): boolean {
  const row = routineBy(db, routineId)?.nextRunAt;
  if (row === undefined || row <= due) return false;
  const f = read(db, routineId);
  return f.next !== row || f.from === undefined || due < f.from;
}

/** Runs `move`, which writes the routine's next time, and remembers that this server did it. In one save with the move. */
export function movedOn(db: Db, routineId: string, move: () => void): void {
  const before = routineBy(db, routineId)?.nextRunAt;
  move();
  const next = routineBy(db, routineId)?.nextRunAt;
  if (next === undefined) return;
  const f = read(db, routineId);
  const from = f.from !== undefined && f.next === before ? f.from : (before ?? next);
  setMeta(db, firedKey(routineId), JSON.stringify({ ...f, next, from }));
}

/** The person gave the routine another hour, or switched it off or on: no time from before that is open any more. */
export function closeOpen(db: Db, routineId: string): void {
  const { from: _from, next: _next, ...f } = read(db, routineId);
  setMeta(db, firedKey(routineId), JSON.stringify(f));
}

/** This time was started with this Run. */
export function noteStarted(db: Db, routineId: string, due: string, runId: string): void {
  const f = read(db, routineId);
  const all = starts(f);
  const asked = (f.asked ?? []).filter((a) => a.due !== due);
  const earlier = all.slice(-(KEEP - 1));
  // a start that is forgotten closes the times up to it, so it can not be started and told again
  const gone = all.length > earlier.length ? Number(all[0]!.due) + 1 : 0;
  setMeta(
    db,
    firedKey(routineId),
    JSON.stringify({
      ...f,
      due,
      runId,
      earlier,
      asked,
      ...(f.from !== undefined ? { from: Math.max(f.from, gone) } : {}),
    }),
  );
}
