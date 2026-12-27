// One-time clean-up (27 Dec 2026): before a colleague was refused (lib/others-own.ts), one could pick the model and the AI account somebody else's own Assistant or outside agent answers with in a shared chat, and
// that choice went on counting: it says which AI reads the person's words, and who pays.
// Two places say who picked: the chat, beside an account, and the event history (agent.model_changed), which names no account. A copy of a chat took the choice along without a word about who made it. So what a
// colleague ever picked for an agent is gathered first; then every chat of that agent that has such a choice loses it, account and model together, unless its own person provably picked it there.
// An agent no colleague ever picked for is not touched.
import { pickedBy } from "../../../lib/account-pick.ts";
import { ensure } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";

const FLAG =
  'CREATE TABLE IF NOT EXISTS "chat_cleanup_done" ("name" TEXT PRIMARY KEY, "at" INTEGER NOT NULL, "closed" INTEGER NOT NULL)';
const NAME = "others_account_picks_v1";
type Seat = { thread: string; agentId: string; model: string | null; accountRef: string | null; accountPick: string | null; deleted_at: number | null };
type Kept = { threadId: string; model: string | null; accountRef: string | null };
type Changed = { model: string; by: string };

type Read = () => Promise<{ threadId: string; agentId: string; model: string; by: string }[]>;
let readChanges: Read | null = null;
/** The host hands over the way to read who changed which model (host/src/seams/model-history.ts). */
export function setModelHistory(read: Read | null): void {
  readChanges = read;
}

/** Who changed the model of which agent in which chat, oldest first. What the server did by itself is nobody's pick. Without the history nothing can be told, so that is an error and never an empty answer. */
async function changes(): Promise<Map<string, Map<string, Changed[]>>> {
  if (!readChanges) throw new Error("The history of model changes can not be read yet.");
  const out = new Map<string, Map<string, Changed[]>>();
  for (const c of await readChanges()) {
    if (c.by.startsWith("svc_")) continue;
    const chats = out.get(c.agentId) ?? new Map<string, Changed[]>();
    chats.set(c.threadId, [...(chats.get(c.threadId) ?? []), { model: c.model, by: c.by }]);
    out.set(c.agentId, chats);
  }
  return out;
}

/** The changes that picked a model. Changing only the effort or the account is written down too, with the model as it was: that is nobody's pick of a model. */
const picksIn = (by: Changed[]): Changed[] => by.filter((c, i) => i === 0 || c.model !== by[i - 1]!.model);

/**
 * Did the agent's own person choose the model that is there now? The first change of a chat does not say what was there before it. Where something may have been, in a copy or beside an account a colleague picked,
 * it proves nothing: in a copy when a colleague picked that model elsewhere, beside such an account always.
 */
function choseModel(owner: string, by: Changed[], picker: string | undefined, copy: boolean, theirs: ReadonlySet<string>): boolean {
  const picks = picksIn(by);
  const last = picks.at(-1);
  if (last?.by !== owner) return false;
  return picks.length > 1 || !((picker !== undefined && picker !== owner) || (copy && theirs.has(last.model)));
}

/** A copy, a reply thread or a chat that carries on from another one. */
const isCopy = (ctx: ChatCtx, thread: string): boolean =>
  ctx.db.all(
    "SELECT 1 AS x FROM chat_fork WHERE thread = ? UNION SELECT 1 FROM chat_level_from WHERE thread = ? UNION SELECT 1 FROM chat_thread WHERE id = ? AND parentThreadId IS NOT NULL",
    thread, thread, thread,
  ).length > 0;

async function dropFor(ctx: ChatCtx, agentId: string, owner: string, chats: Map<string, Changed[]>): Promise<number> {
  const seats = ctx.db.all("SELECT thread, agentId, model, accountRef, accountPick, deleted_at FROM chat_thread_agent WHERE agentId = ?", agentId) as unknown as Seat[];
  const { picks } = (await ctx.call!("host.hook.call.engine.picks_of", { input: { agentId } })) as { picks: Kept[] };
  const kept = new Map(picks.map((p) => [p.threadId, p]));
  const all = seats.map((seat) => {
    const engine = kept.get(seat.thread);
    const by = chats.get(seat.thread) ?? [];
    const picker = pickedBy(seat.accountPick, seat.accountRef ?? undefined);
    const accounts = [seat.accountRef, engine?.accountRef].filter((x): x is string => !!x);
    const models = [seat.model, engine?.model].filter((x): x is string => !!x);
    // only a name proves it: a copy and the engine keep an account without saying who picked it
    const ownAccount = (ref: string): boolean => picker === owner && ref === seat.accountRef;
    return { seat, by, picker, accounts, models, ownAccount, others: (picker !== undefined && picker !== owner) || by.some((c) => c.by !== owner) };
  });
  const theirAccounts = new Set(all.filter((x) => x.others).flatMap((x) => x.accounts.filter((a) => !x.ownAccount(a))));
  const theirModels = new Set([...chats.values()].flatMap(picksIn).filter((c) => c.by !== owner).map((c) => c.model));
  let cleared = 0;
  // the chats that say who picked go last: when the server stops halfway, the copies can still be told from them
  for (const x of [...all].sort((a, b) => Number(a.others) - Number(b.others))) {
    const accounts = x.accounts.filter((a) => theirAccounts.has(a) && !x.ownAccount(a));
    const own = choseModel(owner, x.by, x.picker, isCopy(ctx, x.seat.thread), theirModels) ? picksIn(x.by).at(-1)?.model : undefined;
    // the chat's row can still hold a colleague's model under the one its own person picked later in the engine, and a copy starts with what that row says
    const models = x.models.filter((m) => m !== own && (accounts.length > 0 || theirModels.has(m)));
    if (accounts.length === 0 && models.length === 0) continue;
    const { seat } = x;
    // the engine's own copy first: once the row here is empty, nothing would lead back to it
    await ctx.call!("host.hook.call.engine.forget_picks", { input: { threadId: seat.thread, agentId, accounts, models } });
    // what is there is matched again: the person may have chosen something else in the meantime
    if (seat.accountRef && accounts.includes(seat.accountRef))
      ctx.db.run("UPDATE chat_thread_agent SET accountRef = NULL, accountPick = NULL, version = version + 1, updated_at = ? WHERE thread = ? AND agentId = ? AND accountRef = ? AND accountPick IS ?", ctx.now(), seat.thread, agentId, seat.accountRef, seat.accountPick);
    if (seat.model && models.includes(seat.model))
      ctx.db.run("UPDATE chat_thread_agent SET model = NULL, provider = NULL, effort = NULL, version = version + 1, updated_at = ? WHERE thread = ? AND agentId = ? AND model = ?", ctx.now(), seat.thread, agentId, seat.model);
    if (seat.deleted_at === null) ctx.emit("thread.updated", seat.thread, { threadId: seat.thread, fields: ["agents"] });
    cleared += 1;
  }
  return cleared;
}

/** It counts as done only at the end: when the server stops halfway, or something can not be asked, the next run starts again. */
export async function dropOthersPicks(ctx: ChatCtx): Promise<{ cleared: number; ran: boolean }> {
  ensure(ctx.db);
  ctx.db.run(FLAG);
  if (ctx.db.all('SELECT 1 AS x FROM "chat_cleanup_done" WHERE "name" = ?', NAME).length > 0 || !ctx.call) return { cleared: 0, ran: false };
  const changed = await changes();
  const named = ctx.db.all("SELECT DISTINCT agentId FROM chat_thread_agent WHERE accountPick IS NOT NULL") as unknown as { agentId: string }[];
  let cleared = 0;
  for (const agentId of new Set([...changed.keys(), ...named.map((r) => r.agentId)])) {
    const { owner } = (await ctx.call("host.hook.call.agents.others_own", { input: { agentId } })) as { owner?: string };
    if (owner !== undefined) cleared += await dropFor(ctx, agentId, owner, changed.get(agentId) ?? new Map());
  }
  ctx.db.run('INSERT OR REPLACE INTO "chat_cleanup_done" ("name", "at", "closed") VALUES (?, ?, ?)', NAME, ctx.now(), cleared);
  return { cleared, ran: true };
}
