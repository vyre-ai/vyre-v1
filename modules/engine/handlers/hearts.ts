// Hands a heart on an agent's answer to memory (design part 38). The listener only writes the heart down; a timed job asks memory.hearts.learn a little later, as the person who gave it and only on an
// account they pay for themselves. So a slow AI holds up nothing, a tap taken back at once costs nothing, and a server that stops asks again: a try is counted before memory is asked, five at most.
import { heartIn } from "../../../lib/heart.ts";
import type { HeartEvent } from "../../../lib/heart.ts";
import { engineHost } from "../runtime.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import type { CaptureCall } from "./capture.ts";

/** How long a heart rests before it is read: long enough to take back a slip. */
export const HEART_WAIT_MS = 20_000;
const MINUTE = 60_000;
/** The waits between the five tries. The long last one reaches past an account's pause and, most often, into the next day's quota. */
const WAITS = [10 * MINUTE, 30 * MINUTE, 120 * MINUTE, 720 * MINUTE];
const TOO_OLD_MS = 86_400_000;
const BATCH = 5;

export function noteHeart(ctx: EngineCtx, event: HeartEvent): void {
  const h = heartIn(event);
  if (!h) return;
  ensure(ctx.db);
  if (h.removed) {
    ctx.db.run("DELETE FROM engine_hearts WHERE person = ? AND message_id = ?", h.person, h.messageId);
    return;
  }
  const at = event.at ?? ctx.now();
  // hearts from before this was built, read from an old log, are not paid for now
  if (!h.own || ctx.now() - at > TOO_OLD_MS) return;
  ctx.db.run(
    "INSERT OR IGNORE INTO engine_hearts (person, message_id, thread_id, at, tries, next_at) VALUES (?, ?, ?, ?, 0, ?)",
    h.person,
    h.messageId,
    h.threadId,
    at,
    at + HEART_WAIT_MS,
  );
}

export function noteHeartGone(ctx: EngineCtx, event: HeartEvent): void {
  ensure(ctx.db);
  ctx.db.run("DELETE FROM engine_hearts WHERE message_id = ?", String(event.payload["messageId"] ?? ""));
}

interface Row {
  person: string;
  message_id: string;
  thread_id: string;
  at: number;
  tries: number;
}

/** True when nothing more is to be done with this heart; false asks again later. */
async function handOver(call: CaptureCall, r: Row): Promise<boolean> {
  const as = r.person;
  const { message } = (await call("chat.message.get", { threadId: r.thread_id, messageId: r.message_id }, as)) as {
    message?: { author?: { kind?: string; id?: string } };
  };
  if (message?.author?.kind !== "agent" || !message.author.id) return true;
  const paid = (await call(
    "engine.account.resolve",
    { threadId: r.thread_id, agentId: message.author.id, askerId: as, dry: true },
    as,
  )) as { accountRef?: string | null; payer?: string | null; needsYes?: unknown };
  if (!paid.accountRef || paid.payer !== as || paid.needsYes) return true;
  const { accounts } = (await call("engine.accounts.list", {}, as)) as {
    accounts: Array<{ ref: string; driver: string; kind: string; spaceKey?: boolean }>;
  };
  const a = accounts.find((x) => x.ref === paid.accountRef);
  if (!a) return true;
  const account = { ref: a.ref, driver: a.driver, kind: a.kind, payer: as, ...(a.spaceKey ? { spaceKey: true } : {}) };
  const out = (await call(
    "memory.hearts.learn",
    { threadId: r.thread_id, messageId: r.message_id, account },
    as,
  )) as { why?: string };
  return out.why !== "later";
}

export async function sweepHearts(
  ctx: EngineCtx,
  call: CaptureCall | null = engineHost()?.call ?? null,
): Promise<string[]> {
  if (!call) return [];
  ensure(ctx.db);
  const due = ctx.db.all(
    "SELECT person, message_id, thread_id, at, tries FROM engine_hearts WHERE next_at <= ? ORDER BY next_at LIMIT ?",
    ctx.now(),
    BATCH,
  ) as Row[];
  const done: string[] = [];
  for (const r of due) {
    // the heart as it was read: one taken back meanwhile is gone, and one given again is another heart with its own turn
    const same = [r.person, r.message_id, r.at] as const;
    const where = "WHERE person = ? AND message_id = ? AND at = ?";
    if (ctx.db.all(`SELECT 1 AS x FROM engine_hearts ${where} AND tries = ?`, ...same, r.tries).length === 0) continue;
    const wait = WAITS[r.tries];
    ctx.db.run(
      `UPDATE engine_hearts SET tries = tries + 1, next_at = ? ${where}`,
      ctx.now() + (wait ?? WAITS[WAITS.length - 1]!),
      ...same,
    );
    // the fifth try was cut off by a stop: it had its chances
    let over = r.tries > WAITS.length;
    if (!over) {
      try {
        over = await handOver(call, r);
      } catch (e) {
        ctx.log.warn("a heart could not be read by memory yet", {
          threadId: r.thread_id,
          messageId: r.message_id,
          tries: r.tries + 1,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    if (!over && wait !== undefined) continue;
    ctx.db.run(`DELETE FROM engine_hearts ${where}`, ...same);
    done.push(r.message_id);
  }
  return done;
}

export const heartConsumers = {
  "engine.heart": {
    on: ["message.reacted"],
    run: async (ctx: EngineCtx, event: HeartEvent): Promise<void> => noteHeart(ctx, event),
  },
  "engine.heart_message": {
    on: ["message.deleted"],
    run: async (ctx: EngineCtx, event: HeartEvent): Promise<void> => noteHeartGone(ctx, event),
  },
};

export const heartPeriodic = {
  "engine.hearts": { everyMs: 15_000, run: (ctx: EngineCtx): Promise<string[]> => sweepHearts(ctx) },
};
