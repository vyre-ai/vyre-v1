// Grants (chat design, holes 1 and 3): what lets an outward act go without a hold. A grant is a row: person, act, target, and for an automation the hash of the definition it was given for.
// Only a person's press writes one, and it names the outward steps. An agent's save writes none and clears what was there, and the hash voids a row whatever path changed the definition.
// A step with a template where its target goes reaches something new on each Run: a person who wrote that step owns what it computes (row target *), and a person who only pressed Turn on for a step
// an agent wrote allows the targets it names, so a Run reaching another raises a task. Approving that task adds the one target it reached.
// A person's own message asks for an act this turn: the engine reads the words with lib/asked.ts and writes single-use rows here, as that person. No model output reaches this path. A row follows the request
// through wakes, Jobs and plan approval because it is matched on the thread and the threads above it, and the Gate spends it at the moment the act happens.
import { KEEP_DAYS } from "./offer.ts";
import { LETTER_FORM, LETTER_LOGINS } from "../../../lib/letter-asked.ts";
import { isExact } from "../../../lib/asked.ts";
import { goalSends } from "./goal-send.ts";
import { ANY_TARGET, ASKS_AFTER_OUTSIDE, heldAfterOutside, namedCovers, normalLink, targetsOf } from "../../../lib/grants.ts";
import { isInChat } from "../../../lib/in-chat.ts";
import { unknownFields } from "../../../lib/step-fields.ts";
import { alwaysOutside, fromOutside } from "../../../lib/text-from.ts";
import { isHostService, isPersonPress } from "../../../lib/trust.ts";
import { actOf, clean, newHoldId, raise, sha } from "../projections.ts";
import type { GateCtx, Hold, StepRef } from "../projections.ts";
import { binTake, newJob } from "./many.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Row {
  id: string;
  act: string;
  target: string;
  step_id: string | null;
}
interface NamedRow {
  id: string;
  row: number;
  kind: string;
  created_at: number;
  target: string;
  thread_id: string;
  subject_id: string | null;
  message_id: string;
  used_at: number | null;
}
interface StepIn {
  stepId: string;
  act: string;
  targets: string[];
  computed: boolean;
  changed: boolean;
  /** a person wrote this step; absent is not known, and counts as no */
  person?: boolean;
  /** the step has a field Vyre does not know, or a receiver it cannot read in full */
  unknown?: boolean;
}

/** What only a plain order may name once outside words were read: an address or a number for any act, a teammate for a send. */
const isAddress = (act: string, target: string): boolean => isExact(target) && (act === "send" || !target.startsWith("usr_"));

const newGrantId = (): string => `grt_${newHoldId().slice(4)}`;
const rowOut = (r: Row): Record<string, unknown> => ({
  id: r.id,
  act: r.act,
  target: r.target,
  ...(r.step_id ? { stepId: r.step_id } : {}),
});
const standing = (ctx: GateCtx, automationId: string): Row[] =>
  ctx.db.all(
    "SELECT id, act, target, step_id FROM gate_grants WHERE kind = 'standing' AND subject_id = ?",
    automationId,
  ) as unknown as Row[];

/** The targets of one step after this press. Null keeps nothing for that step. */
function targetsAfter(s: StepIn, kept: string[], press: "save" | "on"): string[] {
  const usual = namedAfter(s, kept, press);
  if (!s.unknown) return usual;
  // a lasting yes needs every field read. A person who wrote the step owns whatever it reaches; nobody else gets one
  return s.person === true && (s.changed || press === "on" || usual.length > 0) ? [...usual, ANY_TARGET] : [];
}

function namedAfter(s: StepIn, kept: string[], press: "save" | "on"): string[] {
  const said = s.targets.filter((x) => x !== ANY_TARGET); // a step that writes the star itself names nobody: the star is a person's to give, below
  // a step that names no receiver goes to whoever its fields say when it runs ("user", a contact id): only a person's own step gets a lasting yes for that
  const named = said.length > 0 ? said : !s.computed && s.person === true ? [ANY_TARGET] : [];
  // new in this save. Only a person's own step may reach whoever it works out; a step an agent wrote gets the receivers it names, whoever pressed Accept, Restore or Make live
  if (s.changed) return s.computed && s.person === true ? [...named, ANY_TARGET] : named;
  const still = s.person === true ? kept : kept.filter((t) => t !== ANY_TARGET); // a star on a step no person wrote is not kept
  if (still.length > 0) return still; // a grant stands for a step this save did not touch
  return press === "on" ? named : []; // Turn on names the step: it allows what the step names, never what it computes
}

/**
 * The definition changed in a way the server made itself and a person asked for, such as the zone of its schedule. The approvals given on the old definition move to the new one, under the same person's
 * name and for the same targets. None is added, and one that was already void (another hash) stays void.
 */
function carry(ctx: GateCtx, input: In, pressed: boolean): unknown {
  if (!pressed || typeof input.fromHash !== "string") return { grants: [] };
  ctx.db.run(
    "UPDATE gate_grants SET def_hash = ? WHERE kind = 'standing' AND subject_id = ? AND def_hash = ?",
    input.defHash,
    input.automationId,
    input.fromHash,
  );
  return { grants: standing(ctx, input.automationId).map(rowOut) };
}

export async function grantsSet(ctx: GateCtx, input: In): Promise<unknown> {
  // the automation capability a person pressed calls this, and it checked their access to the automation; nobody calls it from outside
  if (((ctx.depth ?? 0) === 0 || ctx.forwarded === true) && !isHostService(ctx.principal))
    raise(ctx, "permission.role_lacks_permission", "An automation sets this when it is saved.", {
      reason: "system_only",
    });
  const by = ctx.principal;
  // a person's own press; an outside agent working under its person's setup grant runs as them but has not pressed anything (lib/trust.ts isPersonPress)
  const pressed = isPersonPress(ctx) || isHostService(by);
  if (input.press === "carry") return carry(ctx, input, pressed);
  const before = standing(ctx, input.automationId);
  ctx.db.run("DELETE FROM gate_grants WHERE kind = 'standing' AND subject_id = ?", input.automationId);
  if (!pressed) return { grants: [] }; // an agent's save: the automation holds nothing until a person presses
  const made: Row[] = [];
  for (const s of input.steps as StepIn[]) {
    const kept = before.filter((r) => r.step_id === s.stepId && r.act === s.act).map((r) => r.target);
    for (const target of new Set(targetsAfter(s, kept, input.press))) {
      const row: Row = { id: newGrantId(), act: s.act, target, step_id: s.stepId };
      ctx.db.run(
        "INSERT INTO gate_grants (id, kind, person, act, target, def_hash, subject_id, step_id, created_at) VALUES (?, 'standing', ?, ?, ?, ?, ?, ?, ?)",
        row.id,
        by.id,
        s.act,
        target,
        input.defHash,
        input.automationId,
        s.stepId,
        ctx.now(),
      );
      made.push(row);
    }
  }
  return { grants: made.map(rowOut) };
}

/** Does this automation hold this act for this step, on this very definition, for every target the call reaches? A call that names no target needs a row for the step. */
function stepCovered(ctx: GateCtx, step: StepRef, act: string, targets: readonly string[], unknown: boolean): boolean {
  const rows = ctx.db.all(
    "SELECT target FROM gate_grants WHERE kind = 'standing' AND subject_id = ? AND def_hash = ? AND step_id = ? AND act = ?",
    step.automationId,
    step.defHash,
    step.nodeId,
    act,
  ) as unknown as { target: string }[];
  if (rows.length === 0) return false;
  const held = new Set(rows.map((r) => r.target));
  return held.has(ANY_TARGET) || (!unknown && targets.length > 0 && targets.every((t) => held.has(t)));
}

/** Spend the person's own ask on this call. Every target must be one they named. A request that named none covers any target, and a call that shows none (a crew push, a saved draft) takes any ask for its act: once, and only in a thread no outside content has reached, because nothing checks where it goes. */
/** The chain's outside-content marks: what a stranger wrote was read in one of these threads. `marked` when one is not cleared yet (the person has not spoken since). */
function taintOf(ctx: GateCtx, threads: readonly string[], source?: string): { any: boolean; marked: boolean } {
  // "would this go in a chat that read nothing from outside?" (unmarked) is about words an agent read, never about an Automation a stranger started: that mark always counts
  if (threads.length === 0 || (ctx.unmarked === true && source === undefined && !automationMarked(ctx, threads))) return { any: false, marked: false };
  const rows = ctx.db.all(
    `SELECT cleared_at, source FROM gate_taint WHERE thread_id IN (${threads.map(() => "?").join(", ")})`,
    ...threads,
  ) as unknown as { cleared_at: number | null; source: string | null }[];
  const mine = source === undefined ? rows : rows.filter((t) => String(t.source ?? "").startsWith(source));
  return { any: mine.length > 0, marked: mine.some((t) => t.cleared_at === null) };
}

const automationMarked = (ctx: GateCtx, threads: readonly string[]): boolean =>
  ctx.db.all(`SELECT 1 AS x FROM gate_taint WHERE thread_id IN (${threads.map(() => "?").join(", ")}) AND source LIKE 'automation:%' LIMIT 1`, ...threads).length > 0;

/** Were words from outside read in one of these chats since this person last wrote there? Somebody else writing does not end the wait for a yes this person gave. */
function readSince(ctx: GateCtx, person: string, threads: readonly string[]): boolean {
  if (threads.length === 0 || (ctx.unmarked === true && !automationMarked(ctx, threads))) return false;
  return (
    ctx.db.all(
      `SELECT 1 AS x FROM gate_taint t WHERE t.thread_id IN (${threads.map(() => "?").join(", ")}) AND NOT EXISTS (SELECT 1 FROM gate_spoke s WHERE s.thread_id = t.thread_id AND s.person = ?)`,
      ...threads,
      person,
    ).length > 0
  );
}

/** The chats above this work whose orders are not for it: a job that left Home took its own order along, and what still waits on Home belongs to other jobs. */
const notItsOrders = (ctx: GateCtx, threads: readonly string[]): ReadonlySet<string> =>
  new Set((ctx.db.all(`SELECT subject_id FROM gate_grants WHERE kind = 'job' AND thread_id IN (${threads.map(() => "?").join(", ")})`, ...threads) as unknown as { subject_id: string }[]).map((r) => r.subject_id));

/** The orders of this person in these chats that name each of these addresses, live; null when one of them is not ordered (keepNamed). What they wrote later in any of these chats ends an order too. */
function orderedTo(ctx: GateCtx, person: string, threads: readonly string[], targets: readonly string[], act = "send"): NamedRow[] | null {
  const rows = ctx.db.all(
    `SELECT rowid AS row, id, kind, target, thread_id, subject_id, message_id, used_at, created_at FROM gate_grants WHERE (kind = 'ended' OR (kind = 'named' AND act = ?)) AND person = ? AND expires_at > ? AND thread_id IN (${threads.map(() => "?").join(", ")})`,
    act,
    person,
    ctx.now(),
    ...threads,
  ) as unknown as NamedRow[];
  const ends = rows.filter((r) => r.kind === "ended");
  const others = notItsOrders(ctx, threads);
  // a job that left Home for its own thread is not ended by the next thing said on Home before it went out; only a stop is (callsOff)
  // "all" ends what was ordered before it, "sent" only what had gone out before it; the copy of one message in a reply thread does not end its own order
  const ended = (r: NamedRow): boolean =>
    ends.some((e) => e.message_id !== r.message_id && r.row < e.row && !(e.thread_id === r.subject_id && r.used_at === null) && (e.target === "all" || (r.used_at ?? Infinity) < e.created_at));
  const out = rows.filter((r) => r.kind === "named" && !others.has(r.thread_id) && !ended(r) && targets.some((t) => t.toLowerCase() === r.target.toLowerCase()));
  return targets.every((t) => out.some((r) => r.target.toLowerCase() === t.toLowerCase())) ? out : null;
}
/** An order that went out is marked: it ends with the next message that is not thanks. The copy the same message left in a reply thread is the same order. Returned are the rows to hand back if the call fails. */
function wentOut(ctx: GateCtx, person: string, rows: readonly NamedRow[], act = "send"): string[] {
  const now = ctx.now();
  const fresh = rows.filter((r) => r.used_at === null);
  for (const r of fresh)
    ctx.db.run(
      "UPDATE gate_grants SET used_at = ? WHERE kind = 'named' AND act = ? AND person = ? AND target = ? AND message_id = ? AND used_at IS NULL",
      now,
      act,
      person,
      r.target,
      r.message_id,
    );
  return fresh.map((r) => r.id);
}

type TurnRow = { row: number; id: string; target: string; thread_id: string };
/**
 * An order given in a chat, answered with a change of mind in the reply thread or helper chat below it: for the work down there the order is over. Not the other way round: a next message in a channel starts
 * other work, and leaves what runs in the threads below it alone. `threads` is the chat of the act first, then each one above it.
 */
function notEndedBelow(ctx: GateCtx, turn: { person: string; threads: string[] }, rows: TurnRow[]): TurnRow[] {
  if (rows.length === 0) return rows;
  const ends = ctx.db.all(
    `SELECT rowid AS row, thread_id FROM gate_grants WHERE kind = 'ended' AND target = 'all' AND person = ? AND expires_at > ? AND thread_id IN (${turn.threads.map(() => "?").join(", ")})`,
    turn.person,
    ctx.now(),
    ...turn.threads,
  ) as unknown as { row: number; thread_id: string }[];
  const height = (id: string): number => turn.threads.indexOf(id);
  return rows.filter((r) => !ends.some((e) => r.row < e.row && height(e.thread_id) < height(r.thread_id)));
}

function turnSpent(
  ctx: GateCtx,
  act: string,
  targets: readonly string[],
  turn: { person: string; threads: string[] },
): string[] {
  const marks = turn.threads.map(() => "?").join(", ");
  const t = taintOf(ctx, turn.threads);
  // the one exception: the logins of a letter. The agent opens the letter before it can save them, so the mark that reading leaves does not end this one yes. The call holds no value and no site: a stranger's
  // words can at worst choose which letter is taken, once, and get a login of their own saved, also for somebody else's site; what is there already stays. Not in a chat an Automation started: there a stranger may have picked the letter
  const letter = act === "authority" && targets.length === 1 && (targets[0] === LETTER_LOGINS || targets[0]!.startsWith(LETTER_FORM)) && !taintOf(ctx, turn.threads, "automation:").any;
  if (t.marked && !letter) return [];
  const taint = t.any ? [1] : [];
  const others = notItsOrders(ctx, turn.threads);
  const live = (ctx.db.all(
    `SELECT rowid AS row, id, target, thread_id FROM gate_grants WHERE kind = 'turn' AND person = ? AND act = ? AND used_at IS NULL AND expires_at > ? AND thread_id IN (${marks}) ORDER BY created_at ASC, id ASC`,
    turn.person,
    act,
    ctx.now(),
    ...turn.threads,
  ) as unknown as TurnRow[]).filter((r) => !others.has(r.thread_id));
  const rows = notEndedBelow(ctx, turn, live);
  // giving access: only the very thing the person named, never a request that named nothing, and never in a chat that read a stranger's words
  const exact = act === "authority";
  if (exact && ((t.any && !letter) || targets.length === 0)) return [];
  const named = targets.map((t) => rows.find((r) => r.target !== "" && (exact ? r.target === t || (letter && r.target === LETTER_LOGINS) : namedCovers(r.target, t))));
  const orders = orderedTo(ctx, turn.person, turn.threads, [...new Set(named.flatMap((r) => (r && isAddress(act, r.target) ? [r.target] : [])))]);
  // outside words were read: an address counts only when the person plainly ordered it, and a name is not enough for a send: a stranger can pick an address with that name in it
  if (t.any && (orders === null || (act === "send" && named.some((r) => r !== undefined && !isExact(r.target))))) return [];
  const loose = targets.length === 0 ? rows : rows.filter((r) => r.target === "");
  const spend =
    targets.length > 0 && named.every((r) => r !== undefined)
      ? named.map((r) => r!.id)
      : taint.length === 0 && !exact
        ? loose.slice(0, 1).map((r) => r.id)
        : [];
  if (spend.length === 0) return [];
  const won: string[] = [];
  for (const id of new Set(spend))
    if (ctx.db.run("UPDATE gate_grants SET used_at = ? WHERE id = ? AND used_at IS NULL", ctx.now(), id).changes > 0)
      won.push(id);
  return won.length > 0 && orders !== null ? [...won, ...wentOut(ctx, turn.person, orders)] : won;
}

/** A yes is spent only when the act goes out: a call refused before it leaves (bad input, a provider that said no before sending) hands its turn grants back for a corrected retry in the same turn. */
export async function grantsGiveBack(ctx: GateCtx, input: In): Promise<unknown> {
  if (!isHostService(ctx.principal) && !(ctx.origin === "gate" && (ctx.depth ?? 0) === 0))
    raise(ctx, "permission.role_lacks_permission", "Only the server asks this.", { reason: "system_only" });
  let back = 0;
  for (const id of new Set(input.ids as string[])) {
    back += undoUse(ctx, id);
    // an order comes back with the copy of it in the reply thread
    back += ctx.db.run(
      "UPDATE gate_grants SET used_at = NULL WHERE kind = 'named' AND used_at IS NOT NULL AND (message_id, target) IN (SELECT message_id, target FROM gate_grants WHERE id = ? AND kind = 'named')",
      id,
    ).changes;
    back += ctx.db.run(
      "UPDATE gate_grants SET used_at = NULL WHERE id = ? AND kind IN ('turn', 'binned') AND used_at IS NOT NULL",
      id,
    ).changes;
  }
  return { returned: back };
}

/** The capabilities that approve a hold. A rule never frees them, whatever its scope. */
const NEVER_BY_RULE: ReadonlySet<string> = new Set(["tasks.act", "tasks.review", "tasks.decide"]);

/** The projects of these chats, read as the person, and only when a rule of theirs for a project could cover the act. A chat that cannot be read is in none: the act asks. */
async function projectsOf(ctx: GateCtx, act: string, a: { person: string; threads: string[] }): Promise<string[]> {
  const [any] = ctx.db.all("SELECT 1 FROM gate_grants WHERE kind = 'always' AND person = ? AND act = ? AND project_id IS NOT NULL LIMIT 1", a.person, act);
  if (!any) return [];
  const out: string[] = [];
  for (const threadId of a.threads) {
    try {
      const got = (ctx.readAs ? await ctx.readAs({ principal: { kind: "person", id: a.person } }, "threads.get", { threadId }) : await ctx.call?.("threads.get", { threadId })) as { thread?: { projectId?: string } } | null | undefined;
      if (got?.thread?.projectId) out.push(got.thread.projectId);
    } catch (e) {
      ctx.log?.warn("the project of a chat could not be read, so no rule for a project covers it", { error: e instanceof Error ? e.message : "unknown" });
    }
  }
  return out;
}

/** An Always allow rule that reads on this call, live: a removed or expired rule stops at the next act. */
function alwaysCovered(
  ctx: GateCtx,
  act: string,
  targets: readonly string[],
  a: { person: string; agentId: string; threads: string[]; cap: string; scope?: string | undefined; sender?: string | undefined },
  // a send that is more than plain words: a rule that names the recipient does not cover it (lib/grants.ts plainOnly)
  more: boolean,
  // under a goal, is this send nothing new in it (handlers/goal-send.ts)
  inGoal: ((goalId: string) => boolean) | null,
  // the projects the chat and those above it are in
  projects: readonly string[],
): { use?: string } | null {
  // approving a hold is a person's act: no rule of any scope, and not the any-target rule, covers it (D7-2); the hook never asks for these, and this is the second layer
  if (NEVER_BY_RULE.has(a.cap)) return null;
  // scope `code` is never freed for an agent by any rule, scoped or *: only a person installs code
  if (a.scope === "code") return null;
  // a goal's grants read the same way: rows for the goal's own chats, written from the owner's press, live while the goal runs
  const rows = ctx.db.all(
    "SELECT id, kind, target, agent_id, thread_id, project_id, sender, subject_id FROM gate_grants WHERE kind IN ('always', 'goal') AND person = ? AND act = ? AND expires_at > ?",
    a.person,
    act,
    ctx.now(),
  ) as unknown as { id: string; kind: string; target: string; agent_id: string | null; thread_id: string | null; project_id: string | null; sender: string | null; subject_id: string | null }[];
  // a rule never covers what a stranger may have asked for (TRUST-2.0): it asks when outside words were read since the person last spoke, or else any sender could use the rule. A local change (approve) is ordinary work and stays free, but not a command (ASKS_AFTER_OUTSIDE)
  const askAgain = (act !== "approve" || ASKS_AFTER_OUTSIDE.has(a.cap)) && (taintOf(ctx, a.threads).marked || readSince(ctx, a.person, a.threads));
  // the rule of two: once outside words are in the chat, a rule counts only when it names who or what is reached
  const namedOnly = heldAfterOutside(act) && taintOf(ctx, a.threads).any;
  const covering = rows.find(
    (r) =>
      !(askAgain && r.kind === "always") &&
      !(r.kind === "goal" && inGoal !== null && !inGoal(r.subject_id ?? "")) &&
      (r.agent_id === null || r.agent_id === a.agentId) &&
      (r.thread_id === null || a.threads.includes(r.thread_id)) &&
      (r.project_id === null || projects.includes(r.project_id)) &&
      ((!namedOnly &&
        (r.target === ANY_TARGET ||
          r.target === a.cap ||
          (act === "authority" && a.scope !== undefined && r.target === `${SCOPE_PREFIX}${a.scope}`))) ||
        // and naming who receives it says nothing about another address or number it is sent as
        (!(r.kind === "always" && (more || (r.sender ?? "") !== (a.sender ?? ""))) && targets.length > 0 && targets.every((t) => namedCovers(r.target, t)))),
  );
  if (!covering) return null;
  return covering.kind === "always" ? { use: noteUse(ctx, covering.id, a, act, targets) } : {};
}

/** What went without asking, for the quiet line in the chat: one line for each rule, chat, step and target, with the last time. The answer takes it back when the step did not go (undoUse). */
function noteUse(ctx: GateCtx, ruleId: string, a: { person: string; agentId: string; threads: string[]; cap: string }, act: string, targets: readonly string[]): string {
  const target = targets.join(", ").slice(0, 300);
  const thread = a.threads[0] ?? "";
  const row = () => ctx.db.all("SELECT rowid AS n, used_at FROM gate_rule_uses WHERE rule_id = ? AND thread_id = ? AND cap = ? AND target = ?", ruleId, thread, a.cap, target)[0] as { n: number; used_at: number } | undefined;
  const before = row()?.used_at ?? 0;
  ctx.db.run(
    "INSERT INTO gate_rule_uses (rule_id, person, agent_id, thread_id, act, cap, target, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (rule_id, thread_id, cap, target) DO UPDATE SET used_at = excluded.used_at, agent_id = excluded.agent_id",
    ruleId,
    a.person,
    a.agentId,
    thread,
    act,
    a.cap,
    target,
    ctx.now(),
  );
  return `use_${row()?.n}_${ctx.now()}_${before}`;
}

/** The step did not go: its line shows the time before it again, or goes when there was none. A later use of the same rule stays. */
function undoUse(ctx: GateCtx, id: string): number {
  const m = /^use_(\d+)_(\d+)_(\d+)$/.exec(id);
  if (!m) return 0;
  const [n, at, before] = m.slice(1).map(Number) as [number, number, number];
  return before === 0
    ? ctx.db.run("DELETE FROM gate_rule_uses WHERE rowid = ? AND used_at = ?", n, at).changes
    : ctx.db.run("UPDATE gate_rule_uses SET used_at = ? WHERE rowid = ? AND used_at = ?", before, n, at).changes;
}

/** Only looks and spends nothing: did the person plainly order every one of these addresses, in a chat no automation's words reached? */
function ordered(ctx: GateCtx, targets: readonly string[], turn: { person: string; threads: string[] } | undefined): boolean {
  if (!turn || turn.threads.length === 0 || targets.length === 0 || taintOf(ctx, turn.threads, "automation:").any) return false;
  return orderedTo(ctx, turn.person, turn.threads, targets) !== null;
}

/**
 * Never ask: the person's click covers a send while no outside words ever reached this chat or one above it, cleared or not. After that it goes only to addresses the person wrote themselves (named rows,
 * the whole address and never a part), and not at all where a stranger started the work.
 */
function neverCovered(ctx: GateCtx, act: string, targets: readonly string[], never: { person: string; threads: string[] }): string[] | null {
  if (act !== "send" || never.threads.length === 0) return null;
  const orders = targets.length === 0 ? null : orderedTo(ctx, never.person, never.threads, targets);
  const free = !taintOf(ctx, never.threads).any || (orders !== null && !taintOf(ctx, never.threads, "automation:").any);
  return free ? wentOut(ctx, never.person, orders ?? []) : null;
}

/**
 * A new address on a saved contact: free while no outside words ever reached this chat or one above it, cleared or not. After that only an address the person plainly ordered put there, for the job of that
 * order, and not at all where a stranger started the work.
 */
function changeCovered(ctx: GateCtx, act: string, targets: readonly string[], change: { person: string; threads: string[] }): boolean {
  if (act !== "authority" || change.threads.length === 0) return false;
  if (!taintOf(ctx, change.threads).any) return true;
  if (targets.length === 0 || taintOf(ctx, change.threads, "automation:").any) return false;
  const orders = orderedTo(ctx, change.person, change.threads, targets, act);
  if (orders === null) return false;
  wentOut(ctx, change.person, orders, act);
  return true;
}

/** Whom the person wrote to in this chat, and which address they ordered put on a contact, kept for the job it was given with (lib/named.ts endsIn). What ends here also ends in the copies the same messages left in a reply thread. */
function keepNamed(ctx: GateCtx, input: In, person: string): void {
  const ends = (input.ends as string | undefined) ?? "all";
  if (ends !== "none") {
    ctx.db.run(
      `DELETE FROM gate_grants WHERE kind = 'named' AND person = ? ${ends === "sent" ? "AND used_at IS NOT NULL" : ""}
        AND (thread_id = ? OR message_id IN (SELECT message_id FROM gate_grants WHERE kind = 'named' AND person = ? AND thread_id = ?))`,
      person,
      input.threadId,
      person,
      input.threadId,
    );
    // an order given in a chat below this one is not found from here, so the end is kept and read with the order (orderedTo): the last of each sort
    ctx.db.run("DELETE FROM gate_grants WHERE kind = 'ended' AND person = ? AND thread_id = ? AND target = ?", person, input.threadId, ends);
    ctx.db.run(
      "INSERT INTO gate_grants (id, kind, person, act, target, thread_id, message_id, expires_at, created_at) VALUES (?, 'ended', ?, 'send', ?, ?, ?, ?, ?)",
      newGrantId(),
      person,
      ends,
      input.threadId,
      input.messageId,
      ctx.now() + ORDER_DAYS * DAY_MS,
      ctx.now(),
    );
  }
  // an address counts only by the strict reading (lib/named.ts); a teammate is no stranger, so whom the message asks for is enough
  const members = (input.asked as { act: string; target: string }[])
    .filter((a) => a.act === "send" && a.target.startsWith("usr_") && isExact(a.target))
    .map((a) => a.target);
  const plain = (key: string): string[] => ((input[key] as string[] | undefined) ?? []).filter(isExact);
  const orders = [
    ...[...new Set([...plain("named"), ...members])].map((target) => ({ act: "send", target })),
    ...[...new Set(plain("changes"))].map((target) => ({ act: "authority", target })),
  ];
  for (const { act, target } of orders) {
    ctx.db.run(
      "DELETE FROM gate_grants WHERE kind = 'named' AND act = ? AND person = ? AND thread_id = ? AND target = ?",
      act,
      person,
      input.threadId,
      target,
    );
    ctx.db.run(
      "INSERT INTO gate_grants (id, kind, person, act, target, thread_id, message_id, expires_at, created_at) VALUES (?, 'named', ?, ?, ?, ?, ?, ?, ?)",
      newGrantId(),
      person,
      act,
      target,
      input.threadId,
      input.messageId,
      ctx.now() + ORDER_DAYS * DAY_MS,
      ctx.now(),
    );
  }
  // a stop for one address holds in every chat of theirs
  for (const t of (input.stopped as string[] | undefined) ?? [])
    ctx.db.run("DELETE FROM gate_grants WHERE kind = 'named' AND person = ? AND target = ?", person, t);
}

export async function grantsTake(ctx: GateCtx, input: In): Promise<unknown> {
  if (!isHostService(ctx.principal) && !(ctx.origin === "gate" && (ctx.depth ?? 0) === 0))
    raise(ctx, "permission.role_lacks_permission", "Only the server asks this.", { reason: "system_only" });
  const targets = input.targets as string[];
  if (input.unmarked === true) ctx = { ...ctx, unmarked: true };
  if (input.peek === true) return { granted: ordered(ctx, targets, input.turn) };
  if (input.step) return { granted: stepCovered(ctx, input.step as StepRef, input.act, targets, input.unknown === true) };
  // a redo the reviewer started asks for every send, change of access and delete, whatever rule or earlier order would let it pass
  const turns = [input.always, input.turn, input.never, input.change].filter(Boolean) as { person: string; threads: string[] }[];
  const bin = input.bin as { person: string; threadId: string } | undefined;
  if (turns.some((t) => redoing(ctx, t.threads, t.person)) || (bin && redoing(ctx, [bin.threadId], bin.person)) || (input.outside && redoing(ctx, input.outside.threads as string[]))) return { granted: false };
  if (input.bin) return binTake(ctx, input.bin);
  if (input.change) return { granted: changeCovered(ctx, input.act, targets, input.change) };
  if (input.outside && !taintOf(ctx, input.outside.threads as string[]).any) return { granted: true };
  const sends = input.act === "send" || input.act === "post";
  const inGoal = input.always && sends ? await goalSends(ctx, input.act, targets, input.always) : null;
  const rule = input.always ? alwaysCovered(ctx, input.act, targets, input.always, sends && input.always.plain !== true, inGoal, await projectsOf(ctx, input.act, input.always)) : null;
  if (rule) return { granted: true, ...(rule.use ? { spent: [rule.use] } : {}) };
  const spent = input.turn ? turnSpent(ctx, input.act, targets, input.turn) : [];
  if (spent.length > 0) return { granted: true, spent };
  const free = input.never ? neverCovered(ctx, input.act, targets, input.never) : null;
  return free === null ? { granted: false } : { granted: true, ...(free.length > 0 ? { spent: free } : {}) };
}

/**
 * A goal's standing permissions. The owner's own press names them (`set`, kept as goal_def rows: what was pressed for, never matched). The goals module then says which of the goal's
 * chats they hold in (`threads`, kept as goal rows that alwaysCovered matches), and ends them with an empty list when the goal pauses, stops or ends. A call without a press changes only the chats.
 */
export async function grantsGoal(ctx: GoalsGrantCtx, input: In): Promise<unknown> {
  if (((ctx.depth ?? 0) === 0 || ctx.forwarded === true) && !isHostService(ctx.principal))
    raise(ctx, "permission.role_lacks_permission", "A goal sets this when its owner starts or edits it.", {
      reason: "system_only",
    });
  const now = ctx.now();
  if (input.set !== undefined) {
    if (!(isPersonPress(ctx) && ctx.principal.id === input.person))
      raise(ctx, "permission.role_lacks_permission", "Only the owner's own press grants a goal a permission.", {
        reason: "press_only",
      });
    ctx.db.run("DELETE FROM gate_grants WHERE kind = 'goal_def' AND subject_id = ?", input.goalId);
    for (const s of input.set as { act: string; target: string }[]) {
      if (s.act === "pay" || actOf(s.act).alwaysStops) continue;
      ctx.db.run(
        "INSERT INTO gate_grants (id, kind, person, act, target, subject_id, expires_at, created_at) VALUES (?, 'goal_def', ?, ?, ?, ?, ?, ?)",
        newGrantId(),
        input.person,
        s.act,
        s.target,
        input.goalId,
        input.until,
        now,
      );
    }
  }
  ctx.db.run("DELETE FROM gate_grants WHERE kind = 'goal' AND subject_id = ?", input.goalId);
  const defs = ctx.db.all(
    // this owner's alone: what somebody allowed while the goal was theirs does not go over to the next owner
    "SELECT person, act, target, expires_at FROM gate_grants WHERE kind = 'goal_def' AND subject_id = ? AND person = ?",
    input.goalId,
    input.person,
  ) as unknown as { person: string; act: string; target: string; expires_at: number }[];
  let rows = 0;
  for (const d of defs)
    for (const thread of new Set(input.threads as string[])) {
      ctx.db.run(
        "INSERT INTO gate_grants (id, kind, person, act, target, thread_id, subject_id, expires_at, created_at) VALUES (?, 'goal', ?, ?, ?, ?, ?, ?, ?)",
        newGrantId(),
        d.person,
        d.act,
        d.target,
        thread,
        input.goalId,
        Math.min(d.expires_at, input.until),
        now,
      );
      rows++;
    }
  return { acts: defs.length, rows };
}
type GoalsGrantCtx = GateCtx;

/** The end of a rule that has none: the last moment a date can hold. */
export const NO_END = 8_640_000_000_000_000;
/** An order named in a chat is kept this long. A rule the person allowed has no end. */
const ORDER_DAYS = 30;
const DAY_MS = 86_400_000;
interface AllowRow {
  id: string;
  kind: string;
  act: string;
  target: string;
  agent_id: string | null;
  thread_id: string | null;
  project_id?: string | null;
  subject_id: string | null;
  step_id: string | null;
  expires_at: number | null;
  person: string;
}
/** A rule for one scope of authority is written `scope:<name>`; a rule for the whole of authority is the any-target rule, and is shown as broad. */
export const SCOPE_PREFIX = "scope:";
export const AUTHORITY_SCOPE_NAMES = ["access", "money", "rules", "keys", "agents", "public", "data", "system"] as const;
const allowOut = (r: AllowRow): Record<string, unknown> =>
  clean({
    broad: r.act === "authority" && r.target === ANY_TARGET ? true : undefined,
    id: r.id,
    kind: r.kind === "goal_def" ? "goal" : r.kind,
    act: r.act,
    target: r.target,
    agentId: r.agent_id ?? undefined,
    threadId: r.thread_id ?? undefined,
    projectId: r.project_id ?? undefined,
    automationId: r.kind === "standing" ? (r.subject_id ?? undefined) : undefined,
    goalId: r.kind === "goal_def" ? (r.subject_id ?? undefined) : undefined,
    stepId: r.step_id ?? undefined,
    expiresAt: r.expires_at === NO_END ? undefined : (r.expires_at ?? undefined),
  });
/** may set the Gate rules: what the door asks of gate.rules.set */
export const isAdmin = (ctx: GateCtx): boolean =>
  ctx.authorize?.({ perm: "policy.manage", level: "manage" }, { type: "space", id: ctx.space }).effect === "allow";

/** Always allow. It names who it lets through, so it never reaches further than that agent or chat. Local changes are a person's own to allow; an outward act needs an admin; money stays a Need. */
export async function allowSet(ctx: GateCtx, input: In): Promise<unknown> {
  if (ctx.principal.kind !== "person")
    raise(ctx, "permission.role_lacks_permission", "Only a person allows this.", { reason: "people_only" });
  const narrowed = Boolean(input.agentId || input.threadId || input.projectId);
  if (narrowed === (input.everywhere === true))
    raise(ctx, "validation.bad_input", "Say what it covers: an agent, a chat or a project, or everywhere.");
  if (input.act === "pay")
    raise(ctx, "permission.role_lacks_permission", "Sending money always asks.", { reason: "money" });
  if (input.act === "authority" && input.target === `${SCOPE_PREFIX}code`)
    raise(ctx, "validation.bad_input", "Installing code is always a person's: no rule frees it for an agent.", { field: "target" });
  if (input.act === "authority" && input.target !== ANY_TARGET && !AUTHORITY_SCOPE_NAMES.some((n) => input.target === `${SCOPE_PREFIX}${n}`))
    raise(ctx, "validation.bad_input", "A rule for this names one kind of change (scope:access, scope:money, scope:rules, scope:keys, scope:agents, scope:public or scope:data), or all of them.", { field: "target" });
  if (actOf(input.act).alwaysStops)
    raise(ctx, "permission.role_lacks_permission", "A company connection or a sign-in change always asks.", {
      reason: "always_stops",
    });
  // "Always let this agent message Alina": one agent, one named recipient, a send or a post. It reaches no further than that person, so it is the person's own to allow; a wider outward rule needs an admin
  const toOne =
    input.recipient === true &&
    (input.act === "send" || input.act === "post") &&
    Boolean(input.agentId) &&
    input.target !== ANY_TARGET &&
    !String(input.target).includes("*");
  if (input.recipient === true && !toOne)
    raise(ctx, "validation.bad_input", "Always allow for a recipient names one agent and one recipient.");
  if (input.act !== "approve" && !toOne && !isAdmin(ctx))
    raise(ctx, "permission.role_lacks_permission", "An admin allows this.", { reason: "admin_only" });
  // a rule for one chat lets its agents go on without asking, so only somebody who may write in that chat makes one
  if (input.threadId && !(await isInChat(ctx, input.threadId, "use")))
    raise(ctx, "permission.no_grant", "Only somebody who may write in this chat allows this for it.", { reason: "not_in_chat" });
  const now = ctx.now();
  // "Keep asking": no rule, only that the offer is not made again in this chat for a while (handlers/offer.ts)
  if (input.keepAsking === true) {
    if (!toOne || !input.threadId) raise(ctx, "validation.bad_input", "Keep asking is for one agent, one recipient and one chat.");
    ctx.db.run(
      "INSERT INTO gate_grants (id, kind, person, act, target, agent_id, thread_id, expires_at, created_at) VALUES (?, 'keep', ?, ?, ?, ?, ?, ?, ?)",
      newGrantId(),
      ctx.principal.id,
      input.act,
      input.target,
      input.agentId,
      input.threadId,
      now + KEEP_DAYS * DAY_MS,
      now,
    );
    return {};
  }
  const row: AllowRow = {
    id: newGrantId(),
    kind: "always",
    act: input.act,
    target: input.target,
    agent_id: input.agentId ?? null,
    thread_id: input.threadId ?? null,
    project_id: input.projectId ?? null,
    subject_id: null,
    step_id: null,
    expires_at: input.days === undefined ? NO_END : now + input.days * DAY_MS,
    person: ctx.principal.id,
  };
  ctx.db.run(
    "INSERT INTO gate_grants (id, kind, person, act, target, agent_id, thread_id, expires_at, created_at, sender, project_id) VALUES (?, 'always', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    row.id,
    row.person,
    row.act,
    row.target,
    row.agent_id,
    row.thread_id,
    row.expires_at,
    now,
    input.sender ?? null,
    row.project_id,
  );
  return { rule: allowOut(row) };
}

export async function allowList(ctx: GateCtx): Promise<unknown> {
  const me = ctx.actingFor ?? ctx.principal.id;
  const rows = ctx.db.all(
    "SELECT id, kind, act, target, agent_id, thread_id, project_id, subject_id, step_id, expires_at, person FROM gate_grants WHERE person = ? AND kind IN ('always', 'standing', 'goal_def') AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC, id",
    me,
    ctx.now(),
  ) as unknown as AllowRow[];
  return { rules: rows.map(allowOut) };
}

/** What ran under my rules, newest first; in one chat when it is named. A rule that was taken back keeps its lines. */
export async function allowUsed(ctx: GateCtx, input: In): Promise<unknown> {
  const me = ctx.actingFor ?? ctx.principal.id;
  const rows = ctx.db.all(
    `SELECT rule_id, agent_id, thread_id, act, cap, target, used_at FROM gate_rule_uses WHERE person = ?${input.threadId ? " AND thread_id = ?" : ""} ORDER BY used_at DESC, rule_id LIMIT 100`,
    me,
    ...(input.threadId ? [input.threadId] : []),
  ) as unknown as { rule_id: string; agent_id: string; thread_id: string; act: string; cap: string; target: string; used_at: number }[];
  return {
    used: rows.map((r) => clean({ ruleId: r.rule_id, agentId: r.agent_id, threadId: r.thread_id || undefined, act: r.act, cap: r.cap, target: r.target || undefined, usedAt: r.used_at })),
  };
}

export async function allowRemove(ctx: GateCtx, input: In): Promise<unknown> {
  const row = (
    ctx.db.all("SELECT person, kind, subject_id, act, target FROM gate_grants WHERE id = ?", input.id) as unknown as {
      person: string;
      kind: string;
      subject_id: string | null;
      act: string;
      target: string;
    }[]
  )[0];
  if (!row || (row.person !== ctx.principal.id && !isAdmin(ctx)))
    raise(ctx, "permission.not_found", "That rule is not available.");
  ctx.db.run("DELETE FROM gate_grants WHERE id = ?", input.id);
  // taking back a goal's permission ends it in every chat of the goal at once
  if (row.kind === "goal_def")
    ctx.db.run(
      "DELETE FROM gate_grants WHERE kind = 'goal' AND subject_id = ? AND act = ? AND target = ?",
      row.subject_id,
      row.act,
      row.target,
    );
  return { ok: true };
}

const TURN_MS = 24 * 3_600_000;

/** Links are kept as hashes: the known list is for matching, and a link's query string can hold anything. */
async function keepLinks(ctx: GateCtx, thread: string, links: readonly string[], wrote: string | null = null): Promise<void> {
  for (const raw of links) {
    const l = normalLink(raw);
    if (l !== null)
      ctx.db.run(
        "INSERT INTO gate_links (thread_id, link, at, wrote_by) VALUES (?, ?, ?, ?) ON CONFLICT (thread_id, link) DO UPDATE SET wrote_by = COALESCE(gate_links.wrote_by, excluded.wrote_by)",
        thread,
        await sha(l),
        ctx.now(),
        wrote,
      );
  }
}

export async function linksKnown(ctx: GateCtx, input: In): Promise<unknown> {
  const l = normalLink(String(input.url));
  if (l === null) return { known: false };
  const threads = input.threads as string[];
  // In an ordinary chat an agent may open any link (owner, 2 Nov; lead's ruling for rc.26, 12 Nov): read_link and read_docs are GET only, keyless and public hosts only, so a link the agent put
  // together is a read, before or after it read a page. Only a chain that carries an uncleared mark from an Automation's trigger (a stranger-started Run that nobody watches) holds a composed link:
  // there only a link the person gave or the content itself linked to is a read. Residual risk (BACKLOG): a page can ask the agent to open an address that carries chat text. No thread to judge is
  // never free: the hook counts that as composed before it asks.
  if (threads.length > 0 && !taintOf(ctx, threads, "automation:").marked) return { known: true };
  return {
    known:
      ctx.db.all(
        `SELECT 1 AS x FROM gate_links WHERE link = ? AND thread_id IN (${threads.map(() => "?").join(", ")})`,
        await sha(l),
        ...threads,
      ).length > 0,
  };
}

/** Which of these came from outside. For a module about to turn stored text into new text; never a caller's own question. */
export async function textOutside(ctx: GateCtx, input: In): Promise<unknown> {
  if (!isHostService(ctx.principal) && ((ctx.depth ?? 0) === 0 || ctx.forwarded === true))
    raise(ctx, "permission.role_lacks_permission", "Only the server asks this.", { reason: "system_only" });
  const ids = input.ids as string[];
  return { outside: [...new Set([...ids.filter(alwaysOutside), ...fromOutside(ctx.db, ids).keys()])] };
}

const SENT_BACK = "review.sent_back:";

/** Is this a redo Vyre started in one of these chats, for this person (no person: for anyone)? */
function redoing(ctx: GateCtx, threads: readonly string[], person?: string): boolean {
  if (threads.length === 0) return false;
  const marks = threads.map(() => "?").join(", ");
  return ctx.db.all(`SELECT 1 AS x FROM gate_redo WHERE thread_id IN (${marks})${person === undefined ? "" : " AND person = ?"} LIMIT 1`, ...threads, ...(person === undefined ? [] : [person])).length > 0;
}

export async function taintMark(ctx: GateCtx, input: In): Promise<unknown> {
  if (!isHostService(ctx.principal) && !((ctx.origin === "gate" || ctx.origin === "engine") && (ctx.depth ?? 0) === 0))
    raise(ctx, "permission.role_lacks_permission", "Only the server marks this.", { reason: "system_only" });
  // the automatic reviewer sent this person's work back: not outside words, so no mark of that kind. Until they type in the chat again, nothing of theirs goes there without asking
  if (String(input.source).startsWith(SENT_BACK)) {
    for (const t of input.threads as string[]) ctx.db.run("INSERT OR REPLACE INTO gate_redo (thread_id, person, at) VALUES (?, ?, ?)", t, String(input.source).slice(SENT_BACK.length), ctx.now());
    return { ok: true };
  }
  for (const t of input.threads as string[]) {
    ctx.db.run("DELETE FROM gate_spoke WHERE thread_id = ?", t);
    // an uncleared Automation mark is never replaced by a later read's: a stranger's "first open this link" must not lift the holds the mark carries (runs-as review pass 4); the read's links
    // are still kept below, and the mark stays uncleared. A new Automation mark does replace it: when runs-as moves, the mark names the person the work now acts for, who can clear it (pass 4b)
    // what a command printed never takes the place of an earlier mail or page: the check on the person's own computer looks for those (host/src/daemon/check-hook.ts readOutside)
    ctx.db.run(
      "INSERT INTO gate_taint (thread_id, source, at) VALUES (?, ?, ?) ON CONFLICT (thread_id) DO UPDATE SET source = CASE WHEN excluded.source LIKE 'automation:%' THEN excluded.source WHEN gate_taint.cleared_at IS NULL AND gate_taint.source LIKE 'automation:%' THEN gate_taint.source WHEN excluded.source LIKE 'terminal.%' AND gate_taint.source LIKE 'automation:%' THEN 'outside.before' WHEN excluded.source LIKE 'terminal.%' THEN gate_taint.source ELSE excluded.source END, at = excluded.at, cleared_at = NULL",
      t,
      input.source,
      ctx.now(),
    );
    await keepLinks(ctx, t, (input.links ?? []) as string[]);
  }
  return { ok: true };
}

/** What a person's own message asks for this turn. Called by the engine as that person, before the turn starts. It ends what their last message in this thread left unused, and it clears the thread's taint: the person spoke. */
export async function grantsAsk(ctx: GateCtx, input: In): Promise<unknown> {
  if (ctx.principal.kind !== "person")
    raise(ctx, "permission.role_lacks_permission", "Only a person's own message asks.", { reason: "people_only" });
  // a message in this chat is what asks, so only somebody who may write in it can ask here, and take the outside-words mark off
  if (!(await isInChat(ctx, input.threadId, "use")))
    raise(ctx, "permission.no_grant", "Only somebody who may write in this chat asks here.", { reason: "not_in_chat" });
  const person = ctx.principal.id,
    now = ctx.now();
  // the person changed the message: what it asked for is taken back, also an order that went out once and could go out again, and nothing is asked by the new words
  if (input.takeBack === true) {
    ctx.db.run("DELETE FROM gate_grants WHERE (kind = 'named' OR (kind = 'turn' AND used_at IS NULL)) AND person = ? AND message_id = ?", person, input.messageId);
    return { ok: true };
  }
  // one order is one permission, wherever it is carried out: the rows themselves move, spent or not, and keep the message they came from. So nothing can go out twice on it, and a change of that message
  // still takes it back. subject_id is the chat the job left, where a stop can still be said (callsOff)
  if (input.movedFrom !== undefined) {
    if (!(await isInChat(ctx, input.movedFrom, "use")))
      raise(ctx, "permission.no_grant", "Only somebody who may write in this chat asks here.", { reason: "not_in_chat" });
    // what a stranger wrote was read on Home for this job, or is not cleared there: the job is marked itself, so the next thing said on Home does not take the mark off it
    ctx.db.run(
      `INSERT INTO gate_taint (thread_id, source, at) SELECT ?, source, at FROM gate_taint WHERE thread_id = ? AND (cleared_at IS NULL OR at >= (SELECT MIN(created_at) FROM gate_grants WHERE person = ? AND message_id = ? AND thread_id = ?))
       ON CONFLICT (thread_id) DO NOTHING`,
      input.threadId,
      input.movedFrom,
      person,
      input.messageId,
      input.movedFrom,
    );
    ctx.db.run("DELETE FROM gate_spoke WHERE thread_id = ? AND EXISTS (SELECT 1 FROM gate_taint WHERE thread_id = ?)", input.threadId, input.threadId);
    if (ctx.db.all("SELECT 1 FROM gate_grants WHERE kind = 'job' AND thread_id = ?", input.threadId).length === 0)
      ctx.db.run(
        "INSERT INTO gate_grants (id, kind, person, act, target, thread_id, subject_id, message_id, created_at) VALUES (?, 'job', ?, 'send', '', ?, ?, ?, ?)",
        newGrantId(),
        person,
        input.threadId,
        input.movedFrom,
        input.messageId,
        now,
      );
    ctx.db.run(
      "UPDATE gate_grants SET thread_id = ?, subject_id = ? WHERE kind IN ('turn', 'named') AND person = ? AND thread_id = ? AND message_id = ?",
      input.threadId,
      input.movedFrom,
      person,
      input.movedFrom,
      input.messageId,
    );
    return { ok: true };
  }
  // only for jobs from Home: in any other chat the agent reads the stop itself, with the order it belongs to
  if (input.callsOff !== undefined) {
    ctx.db.run(
      `DELETE FROM gate_grants WHERE (kind = 'named' OR (kind = 'turn' AND used_at IS NULL)) AND person = ? AND message_id <> ? AND (subject_id = ?${input.callsOff === "here" ? " OR thread_id = ?" : ""})`,
      person,
      input.messageId,
      input.threadId,
      ...(input.callsOff === "here" ? [input.threadId] : []),
    );
  }
  // the person pressed an option an agent wrote: a change of mind ("do not send it") ends every order before it, but the words are the agent's. So they ask for nothing, make no link known, do not take the
  // outside-words mark off and do not start the count of deletes again
  if (input.pressed === true) {
    ctx.db.run("UPDATE gate_grants SET expires_at = ? WHERE kind = 'turn' AND person = ? AND thread_id = ? AND used_at IS NULL", now, person, input.threadId);
    keepNamed(ctx, { threadId: input.threadId, messageId: input.messageId, asked: [], ends: input.ends === "none" ? "none" : "all" }, person);
    return { ok: true };
  }
  // their own typed words: what the reviewer sent back is theirs to steer again. An answer on a card is not that: the agent wrote the question, after reading what the reviewer found
  if (input.card !== true) ctx.db.run("DELETE FROM gate_redo WHERE thread_id = ? AND person = ?", input.threadId, person);
  // an older ask is taken back when this message arrives, unless the agent has not replied since it: every message the person sends between two replies is one ask. A yes to open something never outlives the next
  // message, because "wait" may be what it says
  const waiting = (input.waiting ?? []) as string[];
  ctx.db.run(
    `UPDATE gate_grants SET expires_at = ? WHERE kind = 'turn' AND person = ? AND thread_id = ? AND used_at IS NULL AND message_id <> ? AND ((created_at <= ? AND message_id NOT IN (${waiting.map(() => "?").join(", ")})) OR act = 'authority')`,
    now,
    person,
    input.threadId,
    input.messageId,
    input.since ?? now,
    ...waiting,
  );
  // the person spoke, so what an outside page said no longer drives the turn. In a task thread an Automation's outside-started Run made, only the person the work acts for clears it: anyone
  // else who types there has not taken the stranger's words off the turn that acts with that person's access (lead 12 Nov, pass 2, 2). The mark reads "automation:<id>:<person>".
  ctx.db.run(
    "UPDATE gate_taint SET cleared_at = ? WHERE thread_id = ? AND cleared_at IS NULL AND (source NOT LIKE 'automation:%' OR source LIKE ?)",
    now,
    input.threadId,
    `automation:%:${person}`,
  );
  for (const a of input.asked as { act: string; target: string }[]) {
    ctx.db.run(
      "INSERT OR IGNORE INTO gate_grants (id, kind, person, act, target, thread_id, message_id, expires_at, created_at) VALUES (?, 'turn', ?, ?, ?, ?, ?, ?, ?)",
      newGrantId(),
      person,
      a.act,
      a.target,
      input.threadId,
      input.messageId,
      now + TURN_MS,
      now,
    );
  }
  keepNamed(ctx, input, person);
  newJob(ctx, person, input.threadId);
  await keepLinks(ctx, input.threadId, (input.links ?? []) as string[], person);
  ctx.db.run("INSERT OR IGNORE INTO gate_spoke (thread_id, person) VALUES (?, ?)", input.threadId, person);
  return { ok: true };
}

/** A person approved a held step: the automation may reach this target from now on, until its definition changes. A step set to ask before sending asks every time,
 * and so does one where the Run filled in part of where it goes, or whose call names no receiver, or has a field Vyre does not know: that yes was for this one message. */
export function addStepTargets(ctx: GateCtx, h: Hold): void {
  const step = h.step;
  if (!step || step.ask === true || step.filled === true || ctx.principal.kind !== "person" || unknownFields(h.input, h.capName).length > 0) return;
  for (const target of targetsOf(h.input)) {
    if (target === ANY_TARGET) continue; // a star in the message is text, maybe a stranger's: never a yes for everybody
    ctx.db.run(
      "INSERT INTO gate_grants (id, kind, person, act, target, def_hash, subject_id, step_id, created_at) VALUES (?, 'standing', ?, ?, ?, ?, ?, ?, ?)",
      newGrantId(),
      ctx.principal.id,
      h.act,
      target,
      step.defHash,
      step.automationId,
      step.nodeId,
      ctx.now(),
    );
  }
}
