// A chat's reach at the door (R-3). The chat module's own reads already keep a thread narrowed to some people to those people; the readers that ask the door directly (search, huddles, the engine) judge the thread by what the door
// knows of it, so the door is told two things whenever a thread's reach, project or seats change:
//   where the thread lives   a thread of a project that is open to the project is a child of the project, so the project's people reach it through the tree. A thread narrowed to some people stays a child of the Space, which gives
//                            nobody anything on a thread, so it is closed unless someone is given it. That is the `home` of a thread.updated event, and the gateway moves the thread there in the same commit (resources.ts).
//   who is let into it       each person seated in a narrowed thread has a grant of their own on it (use), tagged reach:<thread>, kept in step with the seats: seated, they get it; unseated, it is revoked. The owner needs none.
// There is no narrower here: a narrowing that one inherit path forgot would leak, and a closed thread with per-person grants cannot. chat_thread_door remembers what the door was last told, so nothing is said twice, and a call the door
// refuses raises, so the change that needed it is not kept.
import { standsFor } from "../../../host/src/ctx/db.ts";
import { ensure, membersOf, raise, threadBy } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";

type Row = Record<string, unknown>;
const TABLE =
  'CREATE TABLE IF NOT EXISTS "chat_thread_door" ("thread" TEXT PRIMARY KEY, "home" TEXT NOT NULL, "seats" TEXT NOT NULL, "at" INTEGER NOT NULL)';
const ready = new WeakSet<object>();
function ensureTable(ctx: Pick<ChatCtx, "db">): void {
  if (ready.has(ctx.db)) return;
  ctx.db.run(TABLE);
  ready.add(ctx.db);
}

export const reachSource = (threadId: string): string => `reach:${threadId}`;

/** A chat of its own, or a thread listed on its own (a reply chain that was promoted): the kinds whose place at the door follows their reach. A channel's chat, a reply under a message, a run or a helper keep where they were put. */
const followsReach = (t: ThreadRec): boolean => t.kind === "chat" || (t.kind === "thread" && t.listed);

/** What the door should hold for this thread: where it lives (its project when it is open to the project, else the Space), and the people to let in when it is narrowed. */
export function doorOf(ctx: Pick<ChatCtx, "db" | "space">, t: ThreadRec): { home: string; seats: string[] | null } {
  if (!followsReach(t)) return { home: ctx.space, seats: null };
  const narrowed = t.reach === "people";
  const seats = narrowed
    ? membersOf(ctx.db, t.id)
        .filter((p) => p.startsWith("usr_"))
        .sort()
    : null;
  return { home: t.projectId !== undefined && !narrowed ? t.projectId : ctx.space, seats };
}

interface Told {
  home: string;
  seats: string[] | null;
}
function told(ctx: Pick<ChatCtx, "db" | "space">, id: string): Told {
  const r = (ctx.db.all("SELECT home, seats FROM chat_thread_door WHERE thread = ?", id) as Row[])[0];
  if (!r) return { home: ctx.space, seats: null };
  const seats = JSON.parse(String(r["seats"])) as string[] | null;
  return { home: String(r["home"]), seats };
}

/** Make the door say what this thread's reach says. Nothing to do when it already does. */
export async function syncDoor(ctx: ChatCtx, threadId: string): Promise<void> {
  ensure(ctx.db);
  ensureTable(ctx);
  const t = threadBy(ctx.db, threadId);
  const want: Told = t === null ? { home: ctx.space, seats: null } : doorOf(ctx, t);
  const was = told(ctx, threadId);
  const resource = { type: "thread", id: threadId };
  const had = new Set(was.seats ?? []);
  const wants = new Set(want.seats ?? []);
  const add = [...wants].filter((p) => !had.has(p));
  const drop = [...had].filter((p) => !wants.has(p));
  if (want.home === was.home && add.length === 0 && drop.length === 0) return;
  if ((add.length > 0 || drop.length > 0) && !ctx.call)
    raise(ctx, "internal.unavailable", "Who can reach this thread cannot be set just now. Try again in a moment.");
  // the owner holds the thread already: they are among the seats, and never have a grant of their own to give or take back
  const give = add.filter((p) => p !== t?.starter);
  const revoke = drop.filter((p) => p !== t?.starter);
  if (give.length > 0 || revoke.length > 0) await reach(ctx, threadId, give, revoke);
  if (want.home !== was.home && t !== null)
    ctx.emit("thread.updated", threadId, { threadId, fields: ["home"], home: want.home, ...(t.reach !== undefined ? { reach: t.reach } : {}) });
  if (want.home === ctx.space && want.seats === null)
    ctx.db.run("DELETE FROM chat_thread_door WHERE thread = ?", threadId);
  else
    ctx.db.run(
      "INSERT INTO chat_thread_door (thread, home, seats, at) VALUES (?, ?, ?, ?) ON CONFLICT(thread) DO UPDATE SET home = excluded.home, seats = excluded.seats, at = excluded.at",
      threadId,
      want.home,
      JSON.stringify(want.seats),
      ctx.now(),
    );
}

/** Give and take back people's grants through access.reach_grant (system only, `use` on this thread tagged reach:<thread>). A thread the door no longer knows (erased) has nothing to take back; any other refusal stops the change. */
async function reach(ctx: ChatCtx, threadId: string, give: string[], revoke: string[]): Promise<void> {
  try {
    await ctx.call!("access.reach_grant", { threadId, give, revoke });
  } catch (e) {
    const code = (e as { error?: { code?: string } } | null)?.error?.code;
    if (!(code === "validation.not_found" && give.length === 0)) throw e;
  }
}

/** Every thread whose door is not as its reach says: the ones with a project or seats, and those told once that are open now. For the bulk moves (a backfill, a fold). */
export async function syncAllDoors(ctx: ChatCtx, limit = 500): Promise<number> {
  ensure(ctx.db);
  ensureTable(ctx);
  const ids = new Set<string>();
  for (const r of ctx.db.all(
    "SELECT id FROM chat_thread WHERE reach = 'people' AND deleted_at IS NULL ORDER BY id LIMIT ?",
    limit,
  ) as Row[])
    ids.add(String(r["id"]));
  for (const r of ctx.db.all("SELECT thread FROM chat_thread_door ORDER BY thread LIMIT ?", limit) as Row[])
    ids.add(String(r["thread"]));
  let changed = 0;
  for (const id of ids) {
    const t = threadBy(ctx.db, id);
    const want = t === null ? { home: ctx.space, seats: null } : doorOf(ctx, t);
    const was = told(ctx, id);
    if (want.home === was.home && JSON.stringify(want.seats) === JSON.stringify(was.seats)) continue;
    await syncDoor(ctx, id);
    changed++;
  }
  return changed;
}

type Handler = (ctx: ChatCtx, input: Record<string, unknown>) => Promise<unknown>;

/**
 * Every chat capability: when its work wrote to the seats (chat_thread_member, through any route: leave, follow, a departure, a guest, a purge), the threads it wrote are put right with the door before it returns. No route has to remember to.
 * Only those threads are synced: each write names its thread in its parameters (a thread id, or a seat row id that is looked up). A write that names none (a sweep by person) falls back to every narrowed thread, for that call alone.
 */
export function flushSeats(handler: Handler): Handler {
  const wrapped: Handler & { inner?: Handler } = async (ctx, input) => {
    const touched = new Set<string>();
    let sweep = false;
    const watched = new Proxy(ctx.db, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv) as unknown;
        if (prop !== "run" || typeof v !== "function") return v;
        return (sql: string, ...rest: unknown[]) => {
          if (typeof sql === "string" && sql.includes("chat_thread_member") && /^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
            let named = false;
            for (const p of rest.flat()) {
              if (typeof p !== "string") continue;
              if (p.startsWith("thr_")) {
                touched.add(p);
                named = true;
              } else if (p.startsWith("thm_")) {
                for (const r of ctx.db.all("SELECT thread FROM chat_thread_member WHERE id = ?", p) as Row[]) {
                  touched.add(String(r["thread"]));
                  named = true;
                }
              }
            }
            if (!named) sweep = true;
          }
          return (v as (...a: unknown[]) => unknown).call(target, sql, ...rest);
        };
      },
    });
    const db = standsFor(watched, ctx.db);
    const out = await handler({ ...ctx, db } as ChatCtx, input);
    if (sweep) await syncAllDoors(ctx);
    else for (const id of touched) await syncDoor(ctx, id);
    return out;
  };
  wrapped.inner = handler;
  return wrapped;
}

/** Wrap a capability that can change a thread's reach, project or seats: when it has done its work, the door is told. One thread for the ones that name one, every thread for the bulk ones. */
export function toldToTheDoor(handler: Handler, bulk = false): Handler {
  const wrapped: Handler & { inner?: Handler } = async (ctx, input) => {
    const out = await handler(ctx, input);
    if (bulk) {
      await syncAllDoors(ctx);
      return out;
    }
    const named = typeof input["threadId"] === "string" ? input["threadId"] : undefined;
    const made = (out as { thread?: { threadId?: unknown } } | null | undefined)?.thread?.threadId;
    for (const id of new Set([named, typeof made === "string" ? made : undefined]))
      if (id !== undefined) await syncDoor(ctx, id);
    return out;
  };
  wrapped.inner = handler;
  return wrapped;
}
