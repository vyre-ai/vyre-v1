// One small question to an AI on a person's own account, for what memory learns by itself: after a turn (handlers/learn.ts) and from a heart (handlers/hearts.ts). The same day's quota, pauses and
// cheapest model hold for both. A provider's limit or fault never leaves this function: "never" when asking again cannot help, "later" when it may.
import { aiPaused, refusedChats } from "../../packages/contracts/src/errors.ts";
import { cheapestModel } from "./learn-model.ts";
import type { ListedModel } from "./learn-model.ts";
import {
  accountFailed,
  accountOf,
  accountServed,
  capsOf,
  isLimitError,
  MODEL_TTL_MS,
  rememberModel,
  reservationFor,
  reserve,
  settle,
} from "./learn-quota.ts";
import { num } from "./projections.ts";
import type { MemCtx } from "./projections.ts";

export interface TurnAccount {
  ref: string;
  driver: string;
  kind?: string;
  payer?: string;
  spaceKey?: boolean;
}

/**
 * The model this account learns with: the one remembered for it, else the cheapest on its saved list. The list is read passively (probe: false): a learning pass never asks the vendor,
 * so it can never mark the account failing for the person's next turn. A list that cannot be read is asked again in an hour.
 */
async function modelFor(ctx: MemCtx, acct: TurnAccount, record: string, now: number): Promise<string | null> {
  const known = accountOf(ctx, record);
  if (known.model !== null && now - known.modelAt < (known.model === "-" ? MODEL_TTL_MS / 12 : MODEL_TTL_MS))
    return known.model === "-" ? null : known.model;
  let listed: ListedModel[] = [];
  try {
    listed =
      ((await ctx.call("engine.models.list", { accountRef: acct.ref, probe: false })) as { models?: ListedModel[] })
        .models ?? [];
  } catch {
    listed = [];
  }
  const pick = cheapestModel(acct.driver, listed);
  rememberModel(ctx, record, pick ?? "-", now);
  return pick;
}

export interface LearnAsk {
  /** Whose memory it is for. Only their own account pays: someone else's never does. */
  asker: string;
  day: string;
  account: TurnAccount | undefined;
  system: string;
  prompt: string;
  /** The chats whose words are in the prompt: the Space's AI rule for them is asked at the door. */
  chats: string[];
}

type ListedAccount = TurnAccount & { mine: boolean };

/**
 * Where an account's pause, model and sizes are kept. An account the person does not own is shared: everybody on it is the one who pays for their own turns, so what goes wrong for one person
 * there is kept for that person only and never stops learning for the others.
 */
const recordOf = (acct: ListedAccount, asker: string): string => (acct.mine ? acct.ref : `${acct.ref} ${asker}`);

/**
 * The account as the engine lists it for the caller; null when it is not one they can run on. What the caller says about an account is only a claim: without this, naming a teammate's account
 * would pause it for them.
 */
async function ownAccount(ctx: MemCtx, ref: string): Promise<ListedAccount | null> {
  const { accounts } = (await ctx.call("engine.accounts.list", {})) as { accounts: ListedAccount[] };
  return accounts.find((a) => a.ref === ref) ?? null;
}

export async function askLearner(ctx: MemCtx, q: LearnAsk): Promise<{ text: string } | "never" | "later"> {
  const named = q.account;
  if (!named?.ref || !named.driver || (named.payer !== undefined && named.payer !== q.asker)) return "never";
  let acct: ListedAccount | null;
  try {
    acct = await ownAccount(ctx, named.ref);
  } catch (e) {
    ctx.log.warn("memory learning skipped: the accounts could not be read", {
      reason: e instanceof Error ? e.name : "error",
    });
    return "later";
  }
  // nobody says who pays, and it is not the person's own: not theirs to spend
  if (!acct || (named.payer === undefined && !acct.mine)) return "never";
  const record = recordOf(acct, q.asker);
  const now = ctx.now();
  if (accountOf(ctx, record).pausedUntil > now) return "later";
  const model = await modelFor(ctx, acct, record, now);
  if (!model) return "later";
  const chars = q.prompt.length + q.system.length;
  const caps = await capsOf(ctx);
  const held = reservationFor(ctx, record, acct.driver, chars);
  if (reserve(ctx, q.asker, q.day, caps, held) !== null) return "later";
  let out: { text: string; tokensIn: number; tokensOut: number };
  try {
    out = (await ctx.call("engine.complete", {
      accountRef: acct.ref,
      model,
      system: q.system,
      prompt: q.prompt,
      chats: q.chats,
    })) as typeof out;
  } catch (e) {
    settle(ctx, q.asker, q.day, held, null);
    // the person's computer is off or not on a private link: nothing is wrong with the account, so the pass is only skipped and no pause is put on it
    const code = String((e as { code?: unknown })?.code ?? (e as { error?: { code?: unknown } })?.error?.code ?? "");
    if (code === "engine.device_off" || code === "engine.link_insecure" || code === "internal.unavailable") {
      ctx.log.warn("memory learning skipped: the person's computer did not take the pass", { code });
      return "later";
    }
    // the Space's AI rule keeps this chat from this company, or all AI is paused: this pass is skipped, the account is fine
    if (refusedChats(e)) return "never";
    if (aiPaused(e)) return "later";
    accountFailed(ctx, record, ctx.now(), isLimitError(e));
    ctx.log.warn("memory learning paused for an account", {
      limit: isLimitError(e),
      reason: e instanceof Error ? e.name : "error",
    });
    return "later";
  }
  const tokensIn = num(out.tokensIn);
  settle(ctx, q.asker, q.day, held, { tokensIn, tokensOut: num(out.tokensOut) });
  accountServed(ctx, record, chars, tokensIn);
  return { text: String(out.text ?? "") };
}
