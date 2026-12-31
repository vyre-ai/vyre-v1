// "@Reviewer on <model>": which model the person named, found in their own live list of accounts and models. A name that can not be used is said and nothing starts: the reviewer never runs on another model
// than the one asked for. No model name is written here.
import { PLAIN_ASK } from "../../../lib/reviewer.ts";
import { modelName } from "../../../lib/model-names.ts";
import { agentsOf, type ChatCtx } from "../projections.ts";

export type ReviewerModel = { kind: "none" } | { kind: "use"; model: string; account: string; name: string } | { kind: "refused"; said: string };

interface Account {
  ref: string;
  provider: string;
  mine?: boolean;
  models: Array<{ model: string; title?: string; available: boolean }>;
}

/** Words that may follow a model name in a sentence without changing which model is meant. */
const AFTER = new Set(["please", "and", "then", "to", "for", "now", "today", "thanks", "thank", "too", "as", "when", "with", "if", "but", "so", "check"]);

const tokens = (s: string): string[] => s.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)*/g) ?? [];

/** The words after "@Reviewer on", to the end of that line, or nothing when no model is named. */
export function namedAfterReviewer(body: string): string | null {
  return (/@reviewer\b[ \t,]*(?:on|using|with)[ \t]+(?:the[ \t]+)?([^\n]+)/i.exec(body)?.[1] ?? PLAIN_ASK.exec(body)?.[1])?.trim() ?? null;
}

/** How a person may write one model: its title, its readable name and its id, each also without the maker in front. */
function namesOf(a: Account, m: Account["models"][number]): string[][] {
  const out: string[][] = [];
  for (const n of [m.title ?? "", modelName(m.model), m.model]) {
    const t = tokens(n);
    if (t.length === 0) continue;
    out.push(t);
    if (t.length > 1 && (t[0] === "claude" || t[0] === a.provider.toLowerCase())) out.push(t.slice(1));
  }
  return out;
}

export async function reviewerModel(ctx: ChatCtx, threadId: string, body: string): Promise<ReviewerModel> {
  const said = namedAfterReviewer(body);
  if (said === null || !ctx.call) return { kind: "none" };
  const words = tokens(said);
  if (words.length === 0) return { kind: "none" };
  let accounts: Account[];
  let here: string | undefined; // the account this chat runs on
  try {
    // the agent that will start the reviewer (workerFor): asked with it, the list says which account this chat runs on
    const agents = agentsOf(ctx.db, threadId);
    const lead = agents.find((a) => a.mode === "lead") ?? agents[0];
    const cat = (await ctx.call("engine.helper_models", { threadId, ...(lead ? { agentId: lead.agentId } : {}) })) as { accounts: Account[]; parent?: { accountRef?: string } };
    accounts = cat.accounts;
    here = cat.parent?.accountRef;
  } catch (e) {
    ctx.log.warn("the models could not be listed for a call to the reviewer", { reason: e instanceof Error ? e.name : "error" });
    return { kind: "refused", said: "The reviewer was not started: your models could not be listed. Try again, or write @Reviewer without a model." };
  }
  const known = accounts.flatMap((a) => a.models.map((m) => ({ a, m, names: namesOf(a, m) })));
  // a word that belongs to some model name ("mini") after a shorter name means the longer one was meant
  const inNames = new Set(known.flatMap((k) => k.names.flat()));
  const fits = (name: string[]): boolean => {
    if (!name.every((t, i) => words[i] === t)) return false;
    const next = words[name.length];
    return next === undefined || AFTER.has(next) || (!inNames.has(next) && !/^\d/.test(next));
  };
  const longest = Math.max(0, ...known.flatMap((k) => k.names.filter(fits).map((n) => n.length)));
  const meant = longest === 0 ? [] : known.filter((k) => k.names.some((n) => n.length === longest && fits(n)));
  // several accounts may hold the model: the chat's own, then the person's own, and only then one paid for by the Space or shared by a colleague
  const rank = (a: Account): number => (a.ref === here ? 0 : a.mine ? 1 : 2);
  const usable = meant.filter((k) => k.m.available).sort((x, y) => rank(x.a) - rank(y.a))[0];
  if (usable) return { kind: "use", model: usable.m.model, account: usable.a.ref, name: modelName(usable.m.model) };
  const gone = meant[0];
  if (gone) return { kind: "refused", said: `The reviewer was not started: ${modelName(gone.m.model)} can not be used right now.` };
  // "with the new prices" is about the work, not a model: only a maker or family word, or a name with a version, reads as one
  const families = new Set(known.flatMap((k) => k.names.map((n) => n[0]!)).concat(accounts.map((a) => a.provider.toLowerCase())));
  if (!families.has(words[0]!) && !/^[a-z]+[ -]?\d+\.\d+/i.test(said)) return { kind: "none" };
  const can = [...new Set(known.filter((k) => k.m.available).map((k) => modelName(k.m.model)))].slice(0, 8);
  const asked = said.replace(/[ \t]+(please|thanks)\b.*$/i, "").slice(0, 60);
  return { kind: "refused", said: `The reviewer was not started: there is no model called "${asked}" for you.${can.length > 0 ? ` You can use: ${can.join(", ")}.` : ""}` };
}
