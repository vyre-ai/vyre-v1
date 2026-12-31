// The trigger "Something happens" (key happening): which news starts a routine, what the routine is told, and what never starts it again. The list of news is lib/happenings.ts.
import { HAPPENINGS, happeningOf, thingOf } from "../../../lib/happenings.ts";
import type { AutoCtx, Automation, TriggerRef } from "../projections.ts";
import type { DropReason, LoggedEvent, MatchCheck, MatchResult } from "./triggers.ts";

const KEEP_MS = 30 * 86_400_000;

/** May this person open what the news is about, now? Asked every time news arrives, also when an old start is shown or run again. No answer is a no. */
export function maySeeNews(ctx: AutoCtx, person: string, event: string, payload: Readonly<Record<string, unknown>>): boolean {
  const thing = thingOf(event, payload);
  if (!thing || !ctx.mayAll) return false;
  const see = { perm: null, level: "view" } as const;
  try {
    if (HAPPENINGS[event]!.space && !ctx.mayAll([person], see, { type: "space", id: null })) return false;
    if (!ctx.mayAll([person], see, thing)) return false;
    return (thing.type !== "thread" && thing.type !== "channel") || ctx.readsChat?.([person], thing) === true;
  } catch {
    return false;
  }
}

/** What the Run is told: which news, what it is about, and the parts of the event that are listed for it. Never the event itself. */
export function newsPayload(ev: Pick<LoggedEvent, "type" | "payload">): Record<string, unknown> {
  const h = HAPPENINGS[ev.type];
  if (!h) return {};
  return {
    ...Object.fromEntries(h.carries.filter((k) => ev.payload[k] !== undefined).map((k) => [k, ev.payload[k]])),
    event: ev.type,
    what: h.words,
    thing: thingOf(ev.type, ev.payload),
  };
}

/** Is it this trigger's news at all: the event it names, of a kind that may start a routine? */
export function isItsNews(ref: TriggerRef, ev: Pick<LoggedEvent, "type" | "payload">): boolean {
  const h = happeningOf(ref.filter);
  return h !== undefined && h.event === ev.type && Object.entries(h.is.only ?? {}).every(([k, v]) => ev.payload[k] === v);
}

/** Does the news match, and what was looked at: the event it names, then each value it asks for. */
export function explainNews(ref: TriggerRef, ev: Pick<LoggedEvent, "type" | "payload">): MatchResult {
  if (!isItsNews(ref, ev)) return { listens: false, ok: false, checks: [] };
  const where = (ref.filter as { where?: unknown }).where ?? {};
  if (typeof where !== "object" || Array.isArray(where)) return { listens: true, ok: false, error: true, checks: [] };
  const told = newsPayload(ev);
  const checks: MatchCheck[] = [];
  for (const [field, want] of Object.entries(where as Record<string, unknown>)) {
    const ok = JSON.stringify(told[field]) === JSON.stringify(want);
    checks.push({ ok, key: "value", field, want, ...(ok ? {} : { got: told[field] }) });
    if (!ok) return { listens: true, ok: false, checks };
  }
  return { listens: true, ok: true, checks };
}

/** The one event a trigger waits for. */
export const newsNamed = (ref: TriggerRef): string[] => {
  const h = happeningOf(ref.filter);
  return h ? [h.event] : [];
};
/** Is this what a Run was told about news (newsPayload)? */
export const isNews = (p: unknown): p is Record<string, unknown> & { event: string } => {
  const n = p as { event?: unknown; what?: unknown } | null;
  return n !== null && typeof n === "object" && typeof n.event === "string" && typeof n.what === "string" && Object.hasOwn(HAPPENINGS, n.event);
};

const chatKey = (threadId: unknown): string[] => (typeof threadId === "string" && threadId !== "" ? [`thread/${threadId}`] : []);
const keysOf = (ev: LoggedEvent): string[] => {
  const thing = thingOf(ev.type, ev.payload);
  return [
    ...new Set([...(ev.subject && /^[^/]+\/./.test(ev.subject) ? [ev.subject] : []), ...(thing ? [`${thing.type}/${thing.id}`] : []), ...chatKey(ev.payload.threadId), ...(ev.traceId ? [`trace/${ev.traceId}`] : [])]),
  ];
};
/** An agent's work may have come a long way: a routine writes in a chat, its agent makes a task, and the work on that task has a chat of its own. */
const workKeys = (ev: LoggedEvent): string[] => ev.workOf ?? chatKey(ev.chosenBy?.threadId);
interface Touched {
  a: string;
  d: number;
}
/** Two names in the place of an automation: a timer an agent set for itself, and the last word a person wrote in a chat. */
const OWN_TIMER = "timer";
const SPOKE = "spoke";
/**
 * An agent's own timer went off in a chat it works in, and no person wrote there since: nobody asked for this work, and the timer may come from a routine that would so start again each time it goes off. It
 * counts as two routines behind it, so it starts none, and neither does what it touches or hands on.
 */
const timerBehind = (ctx: AutoCtx, keys: readonly string[]): Touched[] =>
  keys.some((k) => {
    const [type, chat, at] = k.split("/");
    if (type !== OWN_TIMER || Number(at) < ctx.now() - KEEP_MS) return false;
    return ctx.db.all("SELECT 1 AS x FROM automations_touched WHERE automation_id = ? AND key = ? AND at > ?", SPOKE, `thread/${chat}`, Number(at)).length === 0;
  })
    ? [{ a: OWN_TIMER, d: 2 }]
    : [];
const touchedBy = (ctx: AutoCtx, keys: readonly string[]): Touched[] =>
  keys.length === 0
    ? []
    : timerBehind(ctx, keys).concat(ctx.db.all(`SELECT automation_id AS a, depth AS d FROM automations_touched WHERE automation_id <> ? AND key IN (${keys.map(() => "?").join(", ")})`, SPOKE, ...keys) as unknown as Touched[]);

/**
 * Keep what a Run changed, and the chat it wrote in: what an agent then does from that chat is the routine's doing too, and is kept the same way. A person who changes the same thing by hand, or writes in
 * that chat, ends it: what comes next was asked by them.
 */
export function noteTouched(ctx: AutoCtx, ev: LoggedEvent, by: string | undefined): void {
  if (ev.byHand === true && by === undefined) {
    for (const key of keysOf(ev)) if (!key.startsWith("thread/") || ev.type === "message.received") ctx.db.run("DELETE FROM automations_touched WHERE key = ?", key);
    if (ev.type === "message.received")
      for (const key of chatKey(ev.payload.threadId)) ctx.db.run("INSERT INTO automations_touched (automation_id, key, depth, at) VALUES (?, ?, 0, ?)", SPOKE, key, ctx.now());
    return;
  }
  const from = by !== undefined ? [{ a: by, d: ev.depth ?? 0 }] : touchedBy(ctx, workKeys(ev));
  if (from.length === 0) return;
  ctx.db.run("DELETE FROM automations_touched WHERE at < ?", ctx.now() - KEEP_MS);
  for (const { a, d } of from)
    for (const key of keysOf(ev))
      ctx.db.run(
        "INSERT INTO automations_touched (automation_id, key, depth, at) VALUES (?, ?, ?, ?) ON CONFLICT (key, automation_id) DO UPDATE SET depth = max(depth, excluded.depth), at = excluded.at",
        a,
        key,
        Number(d),
        ctx.now(),
      );
}

/**
 * Does this news come from the routine's own work? A step of its Run made it, an agent working for it did, or it is later news (nobody's hand) about something its Runs changed. News an agent made for
 * another routine starts none either: two routines could otherwise wake each other for ever, with an agent between them. And news with two routines behind it starts none: one may set off another, but to
 * come back to the first there must always be a second one in between, so no routine reaches itself, whatever the Space's own limit on chains is. Else the depth the chain has by now.
 */
export function ownDoing(ctx: AutoCtx, a: Automation, ev: LoggedEvent, by: string | undefined): DropReason | number {
  if (by === a.id || ev.agentFor === a.id) return "self_trigger";
  if (ev.agentFor !== undefined) return "depth_limit";
  const rows = ev.byHand === true || by !== undefined ? [] : touchedBy(ctx, [...keysOf(ev), ...workKeys(ev)]);
  if (rows.some((r) => r.a === a.id)) return "self_trigger";
  const depth = rows.reduce((m, r) => Math.max(m, Number(r.d)), ev.depth ?? 0);
  return depth >= 2 ? "depth_limit" : depth;
}
