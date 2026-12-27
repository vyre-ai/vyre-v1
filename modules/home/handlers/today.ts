// Today's routines and the first-run checklist (spec 3.1 Layout; ARCH 7.1).
// DECISION: a routine's day is read from what exists, not recomputed: the routine Runs of today (runs.list kind routine since local midnight, matched to my routines by name) give running, done
//   and failed with their result line; the routine's cron gives the times still to come today (scheduler.next_times from now to local midnight) as scheduled. A time that passed with no
//   Run leaves no line: the scheduler's missed list (scheduler.missed) already tells the owner, and Home shows what exists.
// DECISION: the person's day is their profile time zone; the first-run checklist is the spaces onboarding steps, hidden once all five are done or the person dismissed it.
import { clean, emitChecklist, isDone, localDay, me, personTz, raise } from "../projections.ts";
import type { HomeCtx } from "../projections.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Agent {
  agentId: string;
  ownerId: string;
}
interface Routine {
  routineId: string;
  agentId: string;
  title: string;
  cron: string;
  tz?: string;
  enabled: boolean;
}
interface RunRow {
  id: string;
  kind: string;
  name?: string;
  owner: string;
  status: string;
  startedAt: number;
  endedAt?: number;
  summary?: string;
  subject?: { type: string; id: string };
}
type State = "scheduled" | "running" | "done" | "failed";
interface Line {
  agentId: string;
  routineId: string;
  title: string;
  at: number;
  state: State;
  runId?: string;
  resultLine?: string;
}

const stateOf = (status: string): State =>
  status === "succeeded" ? "done" : status === "failed" || status === "stopped" ? "failed" : "running";

export async function routinesToday(ctx: HomeCtx): Promise<unknown> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "Routines are not available right now.");
  const now = ctx.now();
  const tz = await personTz(ctx);
  const day = localDay(now, tz);
  // routines belong to the person who set them, and agent.toml holds only its owner's schedules: the routines of agents I own
  const agents = (
    ((await ctx.call("agents.list", { limit: 500 })) as { agents?: Agent[] } | null)?.agents ?? []
  ).filter((a) => a.ownerId === me(ctx));
  const routines: Routine[] = [];
  for (const a of agents) {
    const r = (await ctx.call("agents.routines.list", { agentId: a.agentId })) as { routines?: Routine[] } | null;
    routines.push(...(r?.routines ?? []).filter((x) => x.enabled));
  }
  const runs =
    (
      (await ctx.call("runs.list", { scope: "mine", kinds: ["routine"], since: day.start, limit: 500 })) as {
        runs?: RunRow[];
      } | null
    )?.runs ?? [];
  const out: Line[] = [];
  for (const rt of routines) {
    const mine = runs
      .filter(
        (r) =>
          r.name === rt.title &&
          r.startedAt >= day.start &&
          (r.subject === undefined || r.subject.id === rt.agentId || r.subject.id === rt.routineId),
      )
      .sort((a, b) => a.startedAt - b.startedAt);
    for (const r of mine) {
      out.push(
        clean({
          agentId: rt.agentId,
          routineId: rt.routineId,
          title: rt.title,
          at: r.startedAt,
          state: stateOf(r.status),
          runId: r.id,
          resultLine: r.summary,
        }),
      );
    }
    const times =
      // a routine runs on the clock of its own zone (UTC when it has none, as in 1.0); `day` only draws the person's day
      ((await ctx.call("scheduler.next_times", { cron: rt.cron, tz: rt.tz ?? "UTC", count: 20 })) as { times?: number[] } | null)
        ?.times ?? [];
    for (const at of times)
      if (at < day.end)
        out.push({ agentId: rt.agentId, routineId: rt.routineId, title: rt.title, at, state: "scheduled" });
  }
  out.sort((a, b) => a.at - b.at || a.title.localeCompare(b.title));
  return { routines: out };
}

// ---- first-run checklist ----

const ORDER = [
  "enter_license",
  "license_other",
  "license_grace",
  "connect_ai_account",
  "photo_and_title",
  "connect_mailbox_and_calendar",
  "meet_assistant",
  "open_first_project",
  "import",
  "invite_someone",
] as const;
const FROM_SPACES: Record<string, (typeof ORDER)[number]> = {
  photo_title: "photo_and_title",
  connect_mailbox: "connect_mailbox_and_calendar",
  meet_assistant: "meet_assistant",
  first_project: "open_first_project",
  import: "import",
};
interface Steps {
  dismissed: boolean;
  steps: { key: string; title: string; done: boolean }[];
}

async function steps(ctx: HomeCtx): Promise<Steps> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "The checklist is not available right now.");
  const got = (await ctx.call("spaces.onboarding.get", {})) as Steps | null;
  return { dismissed: got?.dismissed ?? false, steps: got?.steps ?? [] };
}

// DECISION: two items come from what exists, not from spaces onboarding: an AI account (the person's own, or one the Space shares with agents) and a second person in the Space.
async function aiAccountDone(ctx: HomeCtx): Promise<boolean> {
  const got = (await ctx.call!("providers.list", {}).catch(() => null)) as { providers?: unknown[] } | null;
  return (got?.providers?.length ?? 0) > 0;
}
/** A Personal Space is one person's own: there is nobody to invite. */
async function canInvite(ctx: HomeCtx): Promise<boolean> {
  const space = (await ctx.call!("spaces.matrix", {}).catch(() => null)) as { kind?: string } | null;
  return space?.kind !== "personal";
}

async function secondPersonDone(ctx: HomeCtx): Promise<boolean> {
  const got = (await ctx.call!("members.list", {}).catch(() => null)) as { people?: { status: string }[] } | null;
  return (got?.people ?? []).filter((p) => p.status === "active").length >= 2;
}

// DECISION: nothing marks "meet your assistant" or "first project" as they happen, so those two are also done when what they ask for exists.
async function metAssistant(ctx: HomeCtx): Promise<boolean> {
  const got = (await ctx.call!("agents.list", { section: "personal", limit: 100 }).catch(() => null)) as { agents?: { agentId: string; kind?: string; role?: string }[] } | null;
  const mine = (got?.agents ?? []).find((a) => (a.kind === undefined ? a.role === "assistant" : a.kind === "assistant"));
  if (!mine) return false;
  const chats = (await ctx.call!("threads.list", { kind: ["chat"], mine: true, order: "latest", limit: 100 }).catch(() => null)) as { threads?: { lastMessageAt?: number; agents?: { agentId: string }[] }[] } | null;
  return (chats?.threads ?? []).some((t) => t.lastMessageAt !== undefined && (t.agents ?? []).some((a) => a.agentId === mine.agentId));
}
async function hasProject(ctx: HomeCtx): Promise<boolean> {
  const got = (await ctx.call!("projects.list", { limit: 1 }).catch(() => null)) as { projects?: unknown[] } | null;
  return (got?.projects?.length ?? 0) > 0;
}

// A Space with no license runs no agent (kernel/src/license/rule.ts), so it is said before anyone sets everything up and wonders why nothing answers.
// Who may enter a code is asked for one; everybody else reads who can. With no license service wired (or no answer) nothing is said.
async function licenseLine(ctx: HomeCtx): Promise<{ key: (typeof ORDER)[number]; title: string; done: boolean; ask?: string; askName?: string } | null> {
  const lic = (await ctx.call!("license.status", {}).catch(() => null)) as { state?: string; customer?: string; notice?: string | null } | null;
  // the 30 days of a company from 1.x have no license of their own: Home says only what to do and by when
  const upgradeDay = lic?.customer === undefined ? /until (\d+ [A-Z][a-z]+ \d{4})\./.exec(lic?.notice ?? "")?.[1] : undefined;
  const grace = lic?.state !== "grace" ? null : upgradeDay ? `Enter your license code by ${upgradeDay}` : lic.notice;
  if (!grace && lic?.state !== "none" && lic?.state !== "lapsed") return null;
  const who = (await ctx.call!("identity.whoami", {}).catch(() => null)) as { roles?: string[]; permissions?: string[] } | null;
  if (!who) return null;
  // whoami answers with role names ("Owner"); older callers answered with ids
  const may = who.permissions?.includes("server.update") || (who.roles ?? []).some((r) => /^(rol_)?(owner|admin)$/i.test(r));
  // in the extra days after it ended everything still works: whoever can renew is told, nobody else
  if (grace) return may ? { key: "license_grace", title: grace, done: false } : null;
  if (may) return { key: "enter_license", title: "Enter your license code", done: false };
  const got = (await ctx.call!("members.list", {}).catch(() => null)) as { people?: { id?: string; name?: string; roles?: string[] }[] } | null;
  const owner = got?.people?.find((p) => p.roles?.includes("rol_owner"));
  const title = `${owner?.name ?? "The owner of this Space"} can enter the license code. No agent works without one.`;
  return { key: "license_other", title, done: false, ...(owner?.id && owner.name ? { ask: owner.id, askName: owner.name } : {}) };
}

export async function checklist(ctx: HomeCtx): Promise<unknown> {
  const s = await steps(ctx);
  const items = s.steps
    .filter((x) => FROM_SPACES[x.key])
    .map((x) => ({ key: FROM_SPACES[x.key]!, title: x.title, done: x.done }));
  items.push(
    { key: "connect_ai_account", title: "Connect an AI account", done: await aiAccountDone(ctx) },
  );
  if (await canInvite(ctx)) items.push({ key: "invite_someone", title: "Invite someone", done: await secondPersonDone(ctx) });
  const seen: Partial<Record<(typeof ORDER)[number], (c: HomeCtx) => Promise<boolean>>> = { meet_assistant: metAssistant, open_first_project: hasProject };
  for (const item of items) item.done = item.done || ((await seen[item.key]?.(ctx)) ?? false);
  const license = await licenseLine(ctx);
  // a hidden checklist stays hidden, but the license line is said until the code is in
  if (license && s.dismissed) return { visible: true, items: [license] };
  if (license) items.push(license);
  items.sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  return { visible: !s.dismissed && !isDone(items), items };
}

export async function dismissChecklist(ctx: HomeCtx, _input: In): Promise<unknown> {
  const s = await steps(ctx);
  if (s.dismissed) return { ok: true }; // already hidden: nothing more to say
  await ctx.call!("spaces.onboarding.dismiss", {});
  const all = (await checklist(ctx)) as { items: { done: boolean }[] };
  const done = isDone(all.items);
  emitChecklist(ctx, me(ctx), done ? "done" : "dismissed");
  return { ok: true };
}
