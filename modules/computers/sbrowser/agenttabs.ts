// computers.agent_tabs: what an agent has open, for a person or for code (never an agent's tool). Two places: the agent's profile in the Space browser ("shared", browserd tidy.ts) and the tabs it opened in the
// calling person's own Chrome ("own", apps/chrome tidy.js). Each place says why a tab stays or when it closes by the same code that closes it. It never starts a browser or a computer: a place that is asleep
// gives what it last knew, one that is offline or does not answer gives nothing.
import { personalChrome, ensure } from "../projections.ts";
import type { CompCtx } from "../projections.ts";
import { currentHold } from "./hold.ts";
import { mayWatch, ownProfile } from "./handlers.ts";
import { spaceBrowser } from "./port.ts";

const STAYS = ["watched", "typed", "in_front", "busy", "held"] as const;

export interface AgentTabRow {
  id: string;
  name: string;
  where: "shared" | "own";
  threadId?: string;
  lastUsedAt?: number;
  stays?: (typeof STAYS)[number];
  closesAt?: number;
}

/** A row rebuilt field by field from what a browser said, so nothing else passes through. */
function row(where: AgentTabRow["where"], id: unknown, name: unknown, more: { thread?: unknown; used?: unknown; stays?: unknown; closesAt?: unknown }): AgentTabRow[] {
  if (typeof id !== "string" || typeof name !== "string") return [];
  const stays = STAYS.find((s) => s === more.stays);
  return [
    {
      id: id.slice(0, 100),
      name: name.slice(0, 300),
      where,
      ...(typeof more.thread === "string" && more.thread ? { threadId: more.thread } : {}),
      ...(typeof more.used === "number" ? { lastUsedAt: Math.round(more.used) } : {}),
      ...(stays ? { stays } : typeof more.closesAt === "number" ? { closesAt: Math.round(more.closesAt) } : {}),
    },
  ];
}

async function shared(ctx: CompCtx, agentId: string, person: string, profileId: string): Promise<AgentTabRow[]> {
  const sb = spaceBrowser();
  if (!sb?.tabs) return [];
  try {
    // while another person has the controls, what is open there is theirs to see; a hold that cannot be looked up shows nothing
    const holder = (await currentHold(ctx, sb, profileId))?.personId;
    if (holder !== undefined && holder !== person) return [];
    return (await sb.tabs(profileId)).slice(0, 100).flatMap((t) => row("shared", t.id, t.title || t.url, t));
  } catch {
    return []; // standard-ok: a browser service that does not answer has no rows to give, and this look must not fail the ones from the person's Chrome
  }
}

async function own(ctx: CompCtx, agentId: string, person: string): Promise<AgentTabRow[]> {
  const port = personalChrome();
  if (!port) return [];
  try {
    if (!(await port.available({ space: ctx.space, person }))) return [];
    const out = await port.call({ tool: "chrome_agent_tabs", args: {}, agent: { id: agentId, name: agentId }, space: ctx.space, person, timeoutMs: 1500 });
    const tabs = Array.isArray(out["tabs"]) ? (out["tabs"] as Array<Record<string, unknown> | null>) : [];
    return tabs.slice(0, 100).flatMap((t) => (t ? row("own", t["id"], t["name"], { used: t["lastUsedAt"], stays: t["stays"], closesAt: t["closesAt"] }) : []));
  } catch {
    return []; // standard-ok: a Chrome that went away, or an older extension that does not know the question, has no rows to give
  }
}

export async function agentTabs(ctx: CompCtx, input: { agentId: string }): Promise<{ tabs: AgentTabRow[] }> {
  ensure(ctx.db);
  // the same look as the browser's picture: the agent's owner and whoever may watch; a person with a profile of their own on a shared agent sees only that one
  const mine = await ownProfile(ctx, input.agentId, "own");
  const person = mine ? mine.person : (await mayWatch(ctx, input.agentId)).person;
  const found = await Promise.all([shared(ctx, input.agentId, person, mine?.profileId ?? input.agentId), own(ctx, input.agentId, person)]);
  return { tabs: found.flat().sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)) };
}
