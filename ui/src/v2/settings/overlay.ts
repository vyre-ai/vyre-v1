// What the product's answers become on the Settings page. Pure: the surface reads a capability's answer, this makes the page's own shape of it.
// On a live Space nothing here comes from a sample: what the product cannot answer yet is empty, or says it is not connected (GAPS.md).
import type { Dyn } from "./dyn.ts";
import { makeSettingsLoad } from "./sample.ts";
import { makeSysLoad } from "./sys-sample.ts";
import type { UsageWeek } from "./usage.ts";
import { dateIn, deviceZone } from "../../../../lib/zones.ts";
import { topRole } from "./role-order.ts";

export interface ProviderRow {
  id: string; providerKey: string; name: string; itemName?: string; connection: "subscription" | "api_key" | "local_model"; via: string; scope: "mine" | "shared";
  spaceKey?: boolean; itemId?: string; handle?: string; capCents?: number; agentsUsing: string[]; chatsUsing?: string[] | null; usage: { tokens: number; costCents: number; periodStart: number | string }; state: "ok" | "needs_sign_in" | "failing";
}
interface Principal { id: string; kind: string; name: string; status: string; roles: string[]; title?: string }
interface Role { id: string; name: string; holders: number }

export const money = (cents: number): string => "$" + (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
const providers = (answer: unknown): ProviderRow[] | null => {
  const list = (answer as { providers?: ProviderRow[] } | null)?.providers;
  return Array.isArray(list) ? list : null;
};

/** What the share switch needs: only a key can be given to everyone, and the company key already is. */
const shareOf = (p: ProviderRow): Dyn => ({ isKey: p.connection === "api_key", shared: p.scope === "shared", spaceKey: p.spaceKey === true });

/** What the account line says about where it stands: a repair in words when it fails, else what it costs, is subscribed to, or uses. */
function weekOf(p: ProviderRow): string {
  if (p.state === "needs_sign_in") return "Sign in again";
  if (p.state === "failing") {
    if (p.connection === "subscription") return "Not answering";
    return p.connection === "local_model" ? "The address is not answering." : "The key was refused.";
  }
  return p.connection === "api_key" ? `${money(p.usage.costCents)} this month` : p.via;
}

/** The AI accounts of `providers.list`, as the page lists them. Null when there is no answer. */
export function aiFromProviders(answer: unknown): { order: string[]; accts: Record<string, Dyn> } | null {
  const list = providers(answer);
  if (!list) return null;
  const accts: Record<string, Dyn> = {};
  for (const p of list) {
    accts[p.id] = {
      n: p.itemName ?? p.name,
      kind: p.connection === "subscription" ? `${p.name} subscription` : p.connection === "local_model" ? `${p.name} address` : `${p.name} key`,
      own: p.scope === "mine" ? "Yours" : "Shared",
      week: weekOf(p),
      signed: "", // the product records no sign-in day; periodStart is the start of the month
      repair: p.connection === "subscription" ? "signin" : p.connection === "local_model" ? "address" : "key",
      providerKey: p.providerKey,
      itemId: p.itemId ?? "",
      handle: p.handle ?? "",
      connection: p.connection,
      state: p.state,
      costCents: p.usage?.costCents,
      capCents: p.capCents,
      uses: p.agentsUsing ?? [],
      chats: Array.isArray(p.chatsUsing) ? p.chatsUsing : null,
      tokens: p.usage?.tokens ?? 0,
      ...shareOf(p),
      models: [],
    };
  }
  return { order: list.map((p) => p.id), accts };
}

/** The rows of the AI accounts view. Null when there is no answer. */
export function accountsFromProviders(answer: unknown): Record<string, Dyn> | null {
  const list = providers(answer);
  if (!list) return null;
  const out: Record<string, Dyn> = {};
  for (const p of list) {
    const sub = p.connection === "subscription";
    const since = `${money(p.usage.costCents)} this month`;
    out[p.id] = {
      id: p.id, n: p.itemName ?? p.name, kind: sub ? "sub" : p.connection === "local_model" ? "address" : "key", pct: 0, ...(sub ? {} : { right: money(p.usage.costCents) }),
      sub: p.state === "needs_sign_in" ? "Sign in again" : p.state === "failing" ? (p.connection === "local_model" ? "The address is not answering." : "Not answering") : sub ? p.via : since,
      runs: p.agentsUsing, models: [], signed: "", meter: [sub ? p.via : since], who: p.scope === "mine" ? "you" : "space", ...shareOf(p),
    };
  }
  return out;
}

/** Real money only (L59): a paid key adds what it cost; a plan adds nothing and is listed by name. By tool from the provider's own usage until the ledger answers per week (GAPS.md). */
export function usageFromProviders(answer: unknown): UsageWeek {
  const list = providers(answer) ?? [];
  const keys = list.filter((p) => p.connection !== "subscription" && p.usage.costCents > 0);
  return {
    label: "This month",
    total: keys.reduce((n, p) => n + p.usage.costCents, 0) / 100,
    budget: null,
    byProject: [],
    byTool: keys.map((p) => ({ id: p.id, name: p.itemName ?? p.name, usd: p.usage.costCents / 100 })),
    subscriptions: list.filter((p) => p.connection === "subscription").map((p) => ({ id: p.id, name: p.itemName ?? p.name, note: p.state === "ok" ? p.via : "Sign in again" })),
    time: { total: 0, byProject: [] },
  };
}

/** "after 200 steps", or "never" when the ceiling is off. */
export const checkpointLabel = (r: { steps: number; off: boolean }): string => (r.off ? "never" : `after ${r.steps} steps`);

/** The Settings page with nothing answered: its words and menus, and no invented computers, people, keys, teams or accounts. A service says it is not connected. */
export function emptySettings() {
  const b = makeSettingsLoad();
  b.SAMPLE = false;
  b.BASE_SERVERS = [];
  b.LOAD = []; b.SIZES = []; b.PROVIDERS = []; b.SETUP_LINES = []; b.VAULT_KEYS = []; b.ACCTS = []; b.ASKS = []; b.ALLOWED0 = [];
  b.RMDATA = {} as typeof b.RMDATA;
  b.DEF["lt-space"] = ""; // said only once the product answers its checkpoint
  b.SPACE = "";
  b.GROUPS = b.GROUPS.map((g: Dyn) => (g.id === "space" ? { ...g, label: "This workspace" } : g));
  b.PEOPLE = [];
  b.REPOS = [];
  b.MCPS = [];
  b.ai = { order: [], accts: {} };
  b.keys = [];
  b.teams = [];
  b.LONG_PROJECTS = [];
  b.ME = "you";
  b.MEID = "";
  b.TOOLS = [];
  b.LICENSE = null as Dyn;
  b.INTEG = b.INTEG.map((x: Dyn) => ({ ...x, who: "nothing yet", sub: "", warn: false, renew: false, used: "never", may: "nobody yet" }));
  return b;
}

/** The AI accounts view with nothing answered. */
export function emptySys() {
  const b = makeSysLoad();
  b.SAMPLE = false;
  b.SPACE = "";
  b.ACCTS = {}; b.MORE = {}; b.RUN = {}; b.DEVICES = []; b.KEPT = []; b.FAILS = [];
  return b;
}

export interface Answers { agents?: unknown; chats?: unknown; away?: unknown; space?: unknown; license?: unknown; tools?: unknown; me?: unknown; providers?: unknown; people?: unknown; roles?: unknown; checkpoint?: unknown; projects?: unknown }

/** What the product answered, laid over the page's base. Anything not answered stays as the base has it. */
export function applyOverlay(base: ReturnType<typeof makeSettingsLoad>, a: Answers): ReturnType<typeof makeSettingsLoad> {
  const space = (a.space as { name?: unknown } | null)?.name;
  if (typeof space === "string" && space) {
    base.SPACE = space;
    base.GROUPS = base.GROUPS.map((g: Dyn) => (g.id === "space" ? { ...g, label: space } : g));
  }
  const me = (a.me as { name?: unknown } | null)?.name;
  if (typeof me === "string" && me) base.ME = me;
  const meId = (a.me as { id?: unknown } | null)?.id;
  if (typeof meId === "string") base.MEID = meId;
  // outside agents (mcp.connected.list): the setup grant's giver, its end and whether it ended come as the product says them
  const ag = (a.tools as { agents?: { agentId: string; clientName: string; redirectHost?: string; lastSeenAt?: number; setupBy?: string; setupExpiresAt?: number; setupEnded?: boolean }[] } | null)?.agents;
  if (Array.isArray(ag)) {
    base.TOOLS = ag.map((t) => ({ id: t.agentId, name: t.clientName, on: t.redirectHost ?? "", last: t.lastSeenAt ? dateIn(t.lastSeenAt, deviceZone()) : "never", setupBy: t.setupBy, setupExpiresAt: t.setupExpiresAt, setupEnded: t.setupEnded })) as Dyn;
    for (const t of ag) { base.MENUS["tm-" + t.agentId] = ["everything it can reach", "one project at a time", "read only"]; base.DEF["tm-" + t.agentId] = "everything it can reach"; }
  }
  if (a.license && typeof a.license === "object") base.LICENSE = a.license as Dyn;
  const ai = aiFromProviders(a.providers);
  if (ai) base.ai = ai;
  const more = base as Dyn; // what only the product can say: whether the accounts were read, the agents, and when Away began
  if (ai) more.AIREAD = true;
  const agents = (a.agents as { principals?: Principal[] } | null)?.principals;
  if (Array.isArray(agents)) { more.AGENTS = agents.map((p) => p.name); more.AGENT_NAMES = Object.fromEntries(agents.map((p) => [p.id, p.name])); }
  const chats = (a.chats as { threads?: Dyn[] } | null)?.threads;
  if (Array.isArray(chats)) more.CHAT_NAMES = Object.fromEntries(chats.flatMap((t) => typeof t.threadId === "string" && typeof t.title === "string" && t.title ? [[t.threadId, t.title]] : []));
  const away = a.away as { away?: boolean; since?: number } | null;
  if (away?.away) more.AWAY = away.since;
  const people = (a.people as { principals?: Principal[] } | null)?.principals;
  const roles = (a.roles as { roles?: Role[] } | null)?.roles;
  if (Array.isArray(people) && Array.isArray(roles)) {
    const name = new Map(roles.map((r) => [r.id, r.name]));
    // principalRow carries no email; the title is shown where it has one
    base.PEOPLE = people.map((p) => [p.id, p.name, p.title ?? "", name.get(topRole(p.roles)) ?? ""]);
  }
  if (Array.isArray(roles)) base.ROLES = roles.map((r) => [r.name, base.ROLES.find((x: string[]) => x[0] === r.name)?.[1] ?? ""]);
  const ck = a.checkpoint as { steps: number; off: boolean } | null;
  if (ck && typeof ck.steps === "number") {
    const label = checkpointLabel(ck);
    if (!base.MENUS["lt-space"].includes(label)) base.MENUS["lt-space"].splice(1, 0, label);
    base.DEF["lt-space"] = label;
  }
  const pr = (a.projects as { projects?: { projectId: string; title: string }[] } | null)?.projects;
  if (Array.isArray(pr)) {
    base.LONG_PROJECTS = pr.map((p) => [p.projectId, p.title]);
    for (const p of pr) { base.MENUS["lt-p-" + p.projectId] = ["as the Space does", ...base.MENUS["lt-space"]]; base.DEF["lt-p-" + p.projectId] = "as the Space does"; }
  }
  return base;
}
