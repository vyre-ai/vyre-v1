// The host half of the Run executor (P-L6_24; ruling 31). The runs module drives a Run but can see neither the Automation that owns it nor the steps it holds; the host can ask both through
// their host calls, so it builds what `drive` needs and hands it over through setRunsHost:
//   plan  the Automation's pinned definition (automations.run_plan), start node first, each node a PlanStep with the effects of its step kind
//   exec  one step at a time through steps-core (steps-core.run_step), called AS the Run's principal: a person's Automation acts with that person's access, a Space Automation with its own
// The definition's own error rule is applied here through failureResult. Retry throws so the engine runs the step again with a backoff. Continue records the error and goes on.
// Skip records a skipped step and goes on. Substitute goes on with the configured output. Neither runs the effect again. Route goes to the named step when it exists,
// and only for a listed error code when codes is set. Stop, a missing route, and a code that is not listed fail the run.
// Parallel and Loop are coordinators. Each lane and each iteration is its own child Run. Inner nodes are not on the parent plan.
import { agentStarted } from "../../../lib/run-origin.ts";
import { registry } from "../../../generated/registry.ts";
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { namedAtStart } from "./run-looked.ts";
import { idsIn } from "./text-source.ts";
import { stableJson } from "../../../lib/stuck-rule.ts";
import { definitionHash } from "../../../lib/grants.ts";
import { clampRetry, failureResult } from "../../../lib/step-failure.ts";
import type { StepOnError } from "../../../lib/step-failure.ts";
import { codeForReason, isKeptForRestart, keptForRestart } from "../routes/errors.ts";

type Row = Record<string, unknown>;
interface Branch {
  label?: string;
  to?: string;
}
interface GNode {
  id: string;
  key: string;
  input: Record<string, unknown>;
  next?: string[];
  branches?: Branch[];
  onError?: StepOnError;
}
interface Scope {
  containerNodeId: string;
  laneId?: string;
  iterationIndex?: number;
  iterationKey?: string;
  item?: unknown;
  held?: boolean;
  /** the mark of this round or lane, the same when the loop is tried again (StepCall.once) */
  once?: string;
}
interface PlanLink {
  principal: { kind: "person" | "agent" | "service"; id: string };
  payload?: unknown;
  automationId: string;
  /** who the Run was started by, when an agent was behind it */
  origin?: string;
  scope?: Scope;
  depth?: number;
  /** the agent that filled in what started this Run */
  chosenBy?: { agentId?: string; person?: string; threadId?: string; wroteOnly?: true; reads?: { type: string; id: string | null; person: string }[] };
  /** a test of a definition: always held to the save check */
  test?: boolean;
}
interface Plan {
  link: PlanLink;
  definition: { nodes: GNode[]; start?: string[] };
  /** the steps whose typed-in values an agent chose, each with that agent */
  wrote?: Record<string, NonNullable<PlanLink["chosenBy"]>>;
  /** the steps an agent wrote, also after a person's yes: only for whose words a message holds */
  typedBy?: Record<string, string>;
  /** the message steps that are a person's own word, each with whose */
  words?: Record<string, { person: string; root: string; look?: true }>;
  /** this version was saved after the save check existed */
  checked?: boolean;
  /** a person wrote every step and no agent started the Run */
  byPerson?: boolean;
  /** nobody kept who wrote it, and a person can say on its page that it is theirs */
  unkept?: boolean;
  /** a Space automation: who its records steps read as, and the lists they may read */
  reads?: { person?: string; tester?: boolean; lists: string[] };
}
interface PlanStep {
  id: string;
  key?: string;
  input?: unknown;
  next?: string | null;
  retry?: { max: number; backoff: "none" | "linear" | "exp"; baseMs: number };
  effects?: "read" | "write" | "outward";
  sample?: unknown;
}
interface ChildReport {
  id: string;
  runId?: string;
  status: string;
  error?: string;
  laneId?: string;
  iterationKey?: string;
  iterationIndex?: number;
  held?: boolean;
}
interface LoopIteration {
  iterationKey: string;
  iterationIndex: number;
  item: unknown;
}
interface StepResult {
  output?: unknown;
  next?: string | null;
  wait?: unknown;
  prepare?: { iterations: LoopIteration[] };
  notes?: string[];
  /** The step's input with its blanks filled in. */
  given?: unknown;
}
type Call = Row & { attempt: number; once?: string; redone?: boolean; prepare?: boolean; children?: ChildReport[]; item?: unknown; index?: number };

/**
 * What each round of a loop is about, for its mark: never its place in the list, for a list read again may have somebody else in that place. An item goes by its own id, one without an id (or with an id that is
 * there twice) by what it says. Items that say the same are counted, with how many there are: when that number changed nobody can tell which one is left, so it is a new act. Better twice than never.
 */
export function roundMarks(items: readonly unknown[]): string[] {
  const idOf = (item: unknown): string | undefined => {
    const id = item && typeof item === "object" && !Array.isArray(item) ? (item as { id?: unknown }).id : undefined;
    return typeof id === "string" && id.length > 0 ? id : undefined;
  };
  const count = (of: readonly (string | undefined)[]) => {
    const n = new Map<string | undefined, number>();
    for (const x of of) n.set(x, (n.get(x) ?? 0) + 1);
    return n;
  };
  const ids = items.map(idOf);
  const perId = count(ids);
  const says = items.map((item) => sha256Hex(stableJson(item)));
  const alike = count(says);
  const met = new Map<string, number>();
  return items.map((_, n) => {
    const id = ids[n];
    if (id !== undefined && perId.get(id) === 1) return `id:${id}`;
    const said = says[n]!;
    const nth = (met.get(said) ?? 0) + 1;
    met.set(said, nth);
    return `is:${said}:${nth}/${alike.get(said)}`;
  });
}

export type HostCall = (
  name: string,
  input: unknown,
  as?: { principal: { kind: "person" | "agent" | "service"; id: string }; run?: string; madeFrom?: readonly string[] },
) => Promise<unknown>;

const STEPS = new Map(
  (registry.steps as unknown as { key: string; effects: "read" | "write" | "outward"; sample?: unknown }[]).map(
    (s) => [s.key, s] as const,
  ),
);

/** How many Runs one server drives at once; the rest wait their turn. */
export const MAX_DRIVES = 8;
/** A drive that has not settled after this long is ended (its Run stopped with the reason) and its slot is freed: a call that never answers never holds a slot. */
export const DRIVE_DEADLINE_MS = 600_000;
const DENIED = new Set(["not_a_member", "suspended", "revoked"]);
const TERMINAL = new Set(["succeeded", "failed", "stopped"]);

/**
 * A step that ran as a person who is no longer let in (removed, suspended, revoked) fails the Run with the error the gateway gives for the same case (codeForReason), and the reason
 * rides in the details, so the Run's owner and the Space see why. Everything that reads Run errors understands catalogued codes only.
 */
function refusal(e: unknown): unknown {
  const err = (e as { error?: { code?: string; details?: { reason?: string } } } | null)?.error;
  const reason = err?.details?.reason;
  if (reason === undefined || !DENIED.has(reason)) return e;
  const why: Record<string, string> = {
    not_a_member: "The person this run acts as is no longer a member of this Space, so the run stopped.",
    suspended: "The person this run acts as is suspended or no longer a member of this Space, so the run stopped.",
    revoked: "The person this run acts as has lost access, so the run stopped.",
  };
  return { error: { code: codeForReason(reason), message: why[reason], retryable: false, details: { reason } } };
}

function hostError(code: string, message: string): never {
  const e = new Error(message) as Error & { error: { code: string; message: string; retryable: boolean } };
  e.error = { code, message, retryable: false };
  throw e;
}

const NOBODY_READS = "Nobody has turned this automation on, so it cannot read records. Turn it on to run it.";
const LIST_UNNAMED = "Pick one list in the step that finds records, then turn the automation on again.";
const NOT_YOURS = "You cannot see this list, so a test of this automation cannot read it for you.";
const LOST_LIST = "Whoever turned this automation on can no longer see this list. Somebody who can may turn it on again.";

function lanesOf(n: GNode): { id: string; entry: string }[] {
  if (n.branches && n.branches.length > 0) {
    return n.branches.map((b, i) => ({
      id: (b.label && b.label.trim()) || b.to || `lane_${i + 1}`,
      entry: b.to ?? "",
    }));
  }
  const raw = n.input?.["branches"];
  if (Array.isArray(raw) && raw.every((x) => typeof x === "string")) return raw.map((entry) => ({ id: entry, entry }));
  return [];
}

function successorIds(n: GNode): string[] {
  if (n.key === "loop") return n.next ?? [];
  const branched = lanesOf(n).map((l) => l.entry);
  if (n.branches && n.branches.length > 0) return branched;
  if (n.key === "parallel" && branched.length > 0) return branched;
  return n.next ?? [];
}

function reach(by: Map<string, GNode>, from: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (!id || seen.has(id)) return;
    const n = by.get(id);
    if (!n) return;
    seen.add(id);
    out.push(id);
    if (n.key === "loop") {
      const body = lanesOf(n)[0]?.entry;
      if (body) walk(body);
    }
    for (const s of successorIds(n)) walk(s);
  };
  walk(from);
  return out;
}

/** The first node every lane reaches. The same rule as the canvas join. */
function joinOf(by: Map<string, GNode>, n: GNode): string | null {
  const heads = lanesOf(n)
    .map((l) => l.entry)
    .filter((id) => id.length > 0);
  if (heads.length < 2) return null;
  const sets = heads.map((h) => new Set(reach(by, h)));
  for (const id of reach(by, heads[0]!)) if (sets.every((s) => s.has(id))) return id;
  return null;
}

/** Where a parallel's lanes end: at the node they all reach, and at what the step names as its next. When one lane ends early no node is common to all, and without its next the other lane would take the join into itself: it would run without waiting for the rest, even when the parallel fails. */
function laneStop(by: Map<string, GNode>, n: GNode): Set<string> {
  const join = joinOf(by, n);
  return new Set<string>([n.id, ...(join ? [join] : []), ...(n.next ?? [])]);
}

function walkUntil(by: Map<string, GNode>, from: string, stop: Set<string>): GNode[] {
  const out: GNode[] = [];
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (!id || seen.has(id) || stop.has(id)) return;
    const n = by.get(id);
    if (!n) return;
    seen.add(id);
    out.push(n);
    if (n.key === "parallel") {
      const j = joinOf(by, n);
      if (j) walk(j);
      else for (const s of n.next ?? []) walk(s);
      return;
    }
    if (n.key === "loop") {
      for (const s of n.next ?? []) walk(s);
      return;
    }
    if ((n.key === "if" || n.key === "paths") && lanesOf(n).some((l) => l.entry)) {
      for (const l of lanesOf(n)) walk(l.entry);
      for (const s of n.next ?? []) walk(s);
      return;
    }
    for (const s of successorIds(n)) walk(s);
  };
  walk(from);
  return out;
}

function contained(by: Map<string, GNode>, nodes: GNode[]): Set<string> {
  const inner = new Set<string>();
  const take = (id: string, stop: Set<string>): void => {
    const seen = new Set<string>();
    const walk = (cur: string): void => {
      if (!cur || seen.has(cur) || stop.has(cur)) return;
      const n = by.get(cur);
      if (!n) return;
      seen.add(cur);
      inner.add(cur);
      if (n.key === "loop") {
        const body = lanesOf(n)[0]?.entry;
        if (body) walk(body);
      }
      for (const s of successorIds(n)) walk(s);
    };
    walk(id);
  };
  for (const n of nodes) {
    if (n.key === "parallel") {
      const stop = laneStop(by, n);
      for (const l of lanesOf(n)) if (l.entry) take(l.entry, stop);
    } else if (n.key === "loop") {
      const entry = lanesOf(n)[0]?.entry;
      if (!entry) continue;
      take(entry, new Set<string>([n.id, ...(n.next ?? [])]));
    }
  }
  return inner;
}

/** An if or a set of paths that leads somewhere. */
const forks = (n: GNode): boolean => (n.key === "if" || n.key === "paths") && lanesOf(n).some((l) => l.entry);

const onAPath = (by: Map<string, GNode>, id: string): boolean => [...by.values()].some((n) => forks(n) && lanesOf(n).some((l) => reach(by, l.entry).includes(id)));

/** undefined is "the next one on the plan". A step on a path never says that: the next one there belongs to another path, so a path ends where its line does. */
function stepNext(by: Map<string, GNode>, n: GNode): string | null | undefined {
  if (n.key === "parallel") return joinOf(by, n) ?? n.next?.[0] ?? null;
  if (n.key === "loop") return n.next?.[0] ?? null;
  if (n.next && n.next.length > 0) return n.next[0];
  // the fork itself, when no path was picked for it: on to where its paths come together
  if (forks(n)) return joinOf(by, n);
  return onAPath(by, n.id) ? null : undefined;
}

/** A next that is not on this plan ends the Run. A child plan stops before the join, so its last step must not walk onto the parent. */
function clippedNext(by: Map<string, GNode>, n: GNode, ids: Set<string>): string | null | undefined {
  const next = stepNext(by, n);
  if (next === undefined) return undefined;
  if (next === null || ids.has(next)) return next;
  return null;
}

/** A nested coordinator keeps the loop item the body steps read. The inner key and index stay the ones just above. */
function carryItem(scope: Scope | undefined): Partial<Scope> {
  if (!scope || (scope.item === undefined && scope.iterationKey === undefined)) return {};
  return {
    item: scope.item,
    ...(scope.iterationIndex !== undefined ? { iterationIndex: scope.iterationIndex } : {}),
    ...(scope.iterationKey !== undefined ? { iterationKey: scope.iterationKey } : {}),
  };
}

function concurrencyOf(input: Record<string, unknown>): number {
  const n = typeof input["concurrency"] === "number" ? input["concurrency"] : 1;
  return Math.max(1, Math.min(n, 20));
}

function childSlice(by: Map<string, GNode>, scope: Scope): GNode[] {
  const container = by.get(scope.containerNodeId);
  if (!container) return [];
  if (container.key === "loop") {
    const entry = lanesOf(container)[0]?.entry ?? "";
    if (!entry) return [];
    return walkUntil(by, entry, new Set([container.id, ...(container.next ?? [])]));
  }
  const lane = lanesOf(container).find((l) => l.id === scope.laneId);
  if (!lane?.entry) return [];
  return walkUntil(by, lane.entry, laneStop(by, container));
}

// the key is taken off, not set to undefined: a step is passed on to capabilities that check every key it holds
const withoutWroteOnly = <T extends { wroteOnly?: true }>({ wroteOnly: _, ...rest }: T): Omit<T, "wroteOnly"> => rest;

export function createRunsHost(d: {
  call: HostCall;
  /** The type of a thing access knows, by its id: what started a Run is noted as something it read. */
  typeOf?: (id: string) => string | undefined;
  max?: number;
  /** See DRIVE_DEADLINE_MS. */
  deadlineMs?: number;
  log?: (msg: string, attrs: Record<string, unknown>) => void;
}) {
  const max = d.max ?? MAX_DRIVES;
  const deadlineMs = d.deadlineMs ?? DRIVE_DEADLINE_MS;
  const STUCK = Symbol("stuck");
  /** The drive of one Run as a promise that always settles: a call that throws at once, or never answers, is a failure here and not a leaked slot. */
  const drive = (id: string): Promise<unknown> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<typeof STUCK>((resolve) => {
      timer = setTimeout(() => resolve(STUCK), deadlineMs);
      timer.unref?.();
    });
    let call: Promise<unknown>;
    try {
      call = Promise.resolve(d.call("runs.drive_run", { runId: id }));
    } catch (e) {
      call = Promise.reject(e);
    }
    call.catch(() => undefined);
    return Promise.race([call, late]).finally(() => clearTimeout(timer));
  };
  const waiting: string[] = [];
  const known = new Set<string>(); // queued or being driven
  const again = new Set<string>(); // asked for again while being driven: driven once more when this one ends
  const inflight = new Set<Promise<void>>();
  const later = new Map<string, ReturnType<typeof setTimeout>>(); // a retry whose time has not come
  let active = 0;
  let closing = false; // the server is stopping: nothing new begins, what waits is taken up by the next start (recover)
  let closed: Promise<void> | undefined;
  let gone = false; // the rest of the server closes now: whatever a step still says is not its own answer
  const due = (result: unknown): number | undefined => {
    if (!result || typeof result !== "object") return undefined;
    const at = (result as { retryAt?: unknown }).retryAt;
    return typeof at === "number" && Number.isFinite(at) ? at : undefined;
  };
  const schedule = (runId: string, at: number): void => {
    const prev = later.get(runId);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(
      () => {
        later.delete(runId);
        enqueue(runId);
      },
      Math.min(2_147_483_647, Math.max(0, at - Date.now())),
    ); // a timer cannot hold more than ~24 days; an early call finds the retry not due and schedules again
    later.set(runId, timer);
  };
  const pump = (): void => {
    while (!closing && active < max && waiting.length > 0) {
      const id = waiting.shift()!;
      active += 1;
      const p: Promise<void> = drive(id)
        .then(
          (result) => {
            if (result !== STUCK) return due(result);
            const reason = `It did not finish within ${Math.max(1, Math.round(deadlineMs / 60_000))} min and was ended.`;
            d.log?.("runs.drive_stuck", { runId: id, deadlineMs });
            void stopRun(id, reason);
            return undefined;
          },
          (e: unknown) => {
            d.log?.("runs.drive_failed", {
              runId: id,
              error:
                e instanceof Error ? e.message : String((e as { error?: { message?: string } })?.error?.message ?? e),
            });
            return undefined;
          },
        )
        .then((retryAt) => {
          active -= 1;
          inflight.delete(p);
          known.delete(id);
          if (again.delete(id)) enqueue(id);
          else {
            // the engine returned the time of the next attempt; call again then, without holding a drive slot for the wait
            if (retryAt !== undefined) schedule(id, retryAt);
            pump();
          }
        });
      inflight.add(p);
    }
  };
  function enqueue(runId: string): void {
    if (closing) return;
    if (known.has(runId)) {
      again.add(runId);
      return;
    }
    known.add(runId);
    waiting.push(runId);
    pump();
  }

  async function reportsOf(parentId: string, containerId: string): Promise<ChildReport[]> {
    const links = (await d.call("automations.child_links", {
      parentRunId: parentId,
      containerNodeId: containerId,
    })) as { runId: string; scope: Scope | null }[];
    const out: ChildReport[] = [];
    for (const l of Array.isArray(links) ? links : []) {
      const got = (await d.call("runs.get", { runId: l.runId })) as { run?: { status?: string; summary?: string } };
      const status = got?.run?.status ?? "queued";
      const sc = l.scope ?? { containerNodeId: containerId };
      out.push({
        id: sc.laneId ?? sc.iterationKey ?? l.runId,
        runId: l.runId,
        status,
        ...(status === "failed" ? { error: got?.run?.summary ?? "it did not finish" } : {}),
        laneId: sc.laneId,
        iterationKey: sc.iterationKey,
        iterationIndex: sc.iterationIndex,
        held: sc.held === true,
      });
    }
    return out;
  }

  async function spawn(parentId: string, key: string, scope: Scope, hold: boolean): Promise<void> {
    const made = (await d.call("automations.spawn_child", { parentRunId: parentId, key, scope, hold })) as {
      runId?: string;
    } | null;
    if (made?.runId && !hold) enqueue(made.runId);
  }

  async function stopRun(runId: string, reason: string): Promise<void> {
    try {
      await d.call("runs.stop", { runId, reason });
    } catch {
      /* already finished */
    }
  }

  function toPlan(by: Map<string, GNode>, ordered: GNode[]): PlanStep[] {
    const ids = new Set(ordered.map((n) => n.id));
    return ordered.map((n) => {
      const kind = STEPS.get(n.key);
      // an HTTP request step whose method is written as GET or HEAD reads: a sandbox runs it for real. A method taken from earlier data stays outward, as every other method does.
      const effects =
        n.key === "http_request" && typeof n.input?.["method"] === "string" && /^(GET|HEAD)$/i.test(n.input["method"])
          ? ("read" as const)
          : (kind?.effects ?? "write");
      const requested = n.onError?.max;
      const retry =
        n.onError?.mode === "retry"
          ? {
              max: clampRetry(typeof requested === "number" && Number.isFinite(requested) ? requested : 3),
              backoff: "exp" as const,
              baseMs: 1000,
            }
          : undefined;
      const next = clippedNext(by, n, ids);
      return {
        id: n.id,
        key: n.key,
        input: n.input,
        effects,
        ...(next !== undefined ? { next } : {}),
        ...(kind?.sample !== undefined ? { sample: kind.sample } : {}),
        ...(retry ? { retry } : {}),
      };
    });
  }

  async function resolve(run: {
    id: string;
  }): Promise<{ plan: PlanStep[]; exec: (step: PlanStep, call: never) => Promise<StepResult>; opts: { stopping: () => boolean } } | undefined> {
    const p = (await d.call("automations.run_plan", { runId: run.id })) as Plan | null;
    if (!p || p.definition.nodes.length === 0) return undefined;
    const nodes = p.definition.nodes;
    const defHash = await definitionHash(p.definition);
    const by = new Map(nodes.map((n) => [n.id, n] as const));
    const scope = p.link.scope;
    const ordered = scope?.containerNodeId
      ? childSlice(by, scope)
      : (() => {
          const inner = contained(by, nodes);
          const first = by.get(p.definition.start?.[0] ?? "") ?? nodes.find((n) => !inner.has(n.id)) ?? nodes[0];
          if (!first || inner.has(first.id)) return nodes.filter((n) => !inner.has(n.id));
          return [first, ...nodes.filter((n) => n !== first && !inner.has(n.id))];
        })();
    const plan = toPlan(by, ordered);
    const planIds = new Set(ordered.map((n) => n.id));
    const withGiven = async (runId: string, nodeId: string, step: Promise<unknown>): Promise<unknown> => {
      try {
        return await step;
      } catch (e) {
        const took = (await d.call("steps-core.take_given", { runId, nodeId }).catch((failed: unknown) => {
          d.log?.("the words of a failed step were not kept", { runId, error: failed instanceof Error ? failed.message : String(failed) });
          return undefined;
        })) as { given?: unknown } | undefined;
        if (took?.given !== undefined && e && typeof e === "object") Object.assign(e, { given: took.given });
        throw e;
      }
    };
    const callStep = async (node: GNode, call: Call, extra: Partial<Call>): Promise<StepResult> => {
      const withItem: Call = {
        ...call,
        ...extra,
        trigger: p.link.payload,
        vars: {},
        ...(scope?.item !== undefined || scope?.iterationKey !== undefined
          ? { item: scope.item, index: scope.iterationIndex }
          : {}),
      };
      // a Space automation has no records of its own: its records step reads as the person who turned it on, checked at every read
      const reads = node.key === "records.find" ? p.reads : undefined;
      if (reads && !reads.person) hostError("permission.no_grant", NOBODY_READS);
      const list = (node.input as { type?: unknown }).type;
      if (reads && (typeof list !== "string" || !reads.lists.includes(list)))
        hostError("permission.no_grant", LIST_UNNAMED);
      const wrote = p.wrote?.[node.id];
      // an agent's words may hold what this Run read, so that goes along: the chat it is posted in asks who may open it (modules/steps-core/handlers/step-ref.ts)
      const readAs = p.reads?.person ?? p.link.principal.id;
      // also for a step a person wrote, when an agent wrote another one: a rule before it may have chosen that it runs at all
      const byAgent = p.link.chosenBy !== undefined || Object.keys(p.wrote ?? {}).length > 0;
      const started = byAgent && d.typeOf ? namedAtStart(p.link.payload, d.typeOf) : [];
      if (started.length > 0) await d.call("runs.note_looked", { runId: run.id, things: started });
      const read = byAgent ? ((await d.call("runs.what_it_read", { runId: run.id })) as { type: string; id: string | null; fields?: string[] }[]).map((r) => ({ ...r, person: readAs })) : undefined;
      const answer = (await withGiven(run.id, node.id, d.call(
        "steps-core.run_step",
        {
          node,
          call: withItem,
          run: {
            id: run.id,
            automation: p.link.automationId,
            trigger:
              typeof p.link.origin === "string" && p.link.origin.startsWith("agent:") ? "agent_run" : p.link.trigger,
            defHash,
            ...(p.byPerson === true ? { byPerson: true } : {}),
            // "agent_run" above, but no agent is at work: a job an agent wrote set this off
            ...(p.link.origin?.startsWith("agent:") && !agentStarted(p.link.origin) ? { wroteOnly: true } : {}),
            ...(p.unkept === true ? { unkept: true } : {}),
            // a Run of a version saved before the save check existed reads an unknown name as empty, as it always did; tests and anything saved since are held to the check
            strict: p.link.test === true || p.checked === true,
            ...(typeof p.link.depth === "number" ? { depth: p.link.depth } : {}),
            // an agent that starts or repeats this Run itself is at work, whatever an older Run said
            ...(p.link.chosenBy ? { chosenBy: agentStarted(p.link.origin) ? withoutWroteOnly(p.link.chosenBy) : p.link.chosenBy } : {}),
            ...(wrote ? { wrote } : {}),
            ...(p.typedBy?.[node.id] ? { typedBy: p.typedBy[node.id] } : {}),
            ...(p.words?.[node.id] ? { word: p.words[node.id] } : {}),
            ...(read ? { read } : {}),
            ...(p.definition.ai && (p.definition.ai.keyId || p.definition.ai.backupKeyId)
              ? { ai: p.definition.ai }
              : {}),
          },
        },
        // what the step makes was made from the chat an agent wrote it in, and from what started the Run: a stranger's row leaves its mark on the task named after it
        { principal: reads?.person ? { kind: "person", id: reads.person } : p.link.principal, run: run.id, madeFrom: [...idsIn(p.link.payload), ...(wrote?.threadId ? [wrote.threadId] : [])] },
      )).catch((e: unknown) => {
        const code = (e as { error?: { code?: string } } | null)?.error?.code ?? "";
        if (reads && code.startsWith("permission.")) hostError("permission.no_grant", reads.tester ? NOT_YOURS : LOST_LIST);
        throw e;
      })) as StepResult;
      return answer;
    };
    const finish = (node: GNode, r: StepResult): StepResult => {
      const rest: StepResult = { output: r.output, next: r.next, wait: r.wait, ...(r.notes ? { notes: r.notes } : {}), ...(r.given !== undefined ? { given: r.given } : {}) };
      if (rest.wait) return rest;
      const chosen = rest.next !== undefined ? rest.next : clippedNext(by, node, planIds);
      if (chosen === undefined) return rest;
      if (chosen !== null && !planIds.has(chosen)) return { ...rest, next: null };
      return { ...rest, next: chosen };
    };
    const runParallel = async (node: GNode, call: Call): Promise<StepResult> => {
      const lanes = lanesOf(node);
      let kids = await reportsOf(run.id, node.id);
      const have = new Set(kids.map((k) => k.laneId));
      for (const lane of lanes) {
        if (!lane.entry || have.has(lane.id)) continue;
        await spawn(
          run.id,
          `child:${run.id}:${node.id}:lane:${lane.id}`,
          { ...carryItem(scope), containerNodeId: node.id, laneId: lane.id, ...(call.once ? { once: `${call.once}:${lane.id}` } : {}) },
          false,
        );
      }
      kids = await reportsOf(run.id, node.id);
      for (const lane of lanes) if (!lane.entry) kids.push({ id: lane.id, status: "succeeded", laneId: lane.id });
      if (node.input["waitFor"] === "any" && kids.some((k) => k.status === "succeeded")) {
        for (const k of kids) {
          if (k.runId && !TERMINAL.has(k.status))
            await stopRun(k.runId, "Another lane finished first. Steps that already ran are not undone.");
        }
        kids = await reportsOf(run.id, node.id);
        for (const lane of lanes)
          if (!lane.entry && !kids.some((k) => k.laneId === lane.id))
            kids.push({ id: lane.id, status: "succeeded", laneId: lane.id });
      }
      return finish(node, await callStep(node, call, { children: kids }));
    };
    const releaseLoop = async (node: GNode, kids: ChildReport[]): Promise<ChildReport[]> => {
      const cap = concurrencyOf(node.input);
      const inflight = kids.filter(
        (k) => k.status === "queued" || k.status === "running" || (k.status === "waiting" && k.held !== true),
      );
      if (kids.some((k) => k.status === "failed")) {
        for (const k of kids)
          if (k.held && k.runId && !TERMINAL.has(k.status))
            await stopRun(k.runId, "A loop iteration failed. Steps that already ran are not undone.");
      } else {
        let room = cap - inflight.length;
        const links = (await d.call("automations.child_links", { parentRunId: run.id, containerNodeId: node.id })) as {
          runId: string;
          scope: Scope | null;
        }[];
        const scopes = new Map((Array.isArray(links) ? links : []).map((l) => [l.runId, l.scope] as const));
        const held = kids
          .filter((k) => k.held && k.runId && (k.status === "waiting" || k.status === "queued"))
          .slice()
          .sort((a, b) => (a.iterationIndex ?? 0) - (b.iterationIndex ?? 0));
        for (const k of held) {
          if (room <= 0 || !k.runId) break;
          const prev = scopes.get(k.runId) ?? {
            containerNodeId: node.id,
            iterationKey: k.iterationKey,
            iterationIndex: k.iterationIndex,
          };
          // resumed first: a stop between the two leaves a round that is still held, which the next pass releases; the other way round it would wait for ever
          if (k.status === "waiting") {
            try {
              await d.call("runs.resume", { runId: k.runId, reason: "background" });
            } catch {
              /* not waiting */
            }
          }
          await d.call("automations.patch_scope", { runId: k.runId, scope: { ...prev, held: false } });
          enqueue(k.runId);
          room -= 1;
        }
      }
      return reportsOf(run.id, node.id);
    };
    const runLoop = async (node: GNode, call: Call): Promise<StepResult> => {
      const entry = lanesOf(node)[0]?.entry ?? "";
      const slice = entry ? walkUntil(by, entry, new Set([node.id, ...(node.next ?? [])])) : [];
      if (slice.some((n) => n.key === "loop")) hostError("run.nested_loop", "A loop cannot contain another loop.");
      let kids = await reportsOf(run.id, node.id);
      const started = kids.length > 0;
      // Every pass asks which iterations exist. A retry brings the ones that succeeded along and starts the rest (automations carryFinishedChildren); after the first pass of any other Run nothing is missing.
      const prep = await callStep(node, call, { prepare: true });
      if (!started && !prep.prepare) return finish(node, prep);
      const have = new Set(kids.map((k) => k.iterationKey));
      let room = concurrencyOf(node.input) - kids.filter((k) => !k.held && !TERMINAL.has(k.status)).length;
      const rounds = prep.prepare?.iterations ?? [];
      const marks = roundMarks(rounds.map((it) => it.item));
      for (const [n, it] of rounds.entries()) {
        if (have.has(it.iterationKey)) continue;
        const hold = room <= 0;
        if (!hold) room -= 1;
        await spawn(
          run.id,
          `child:${run.id}:${node.id}:iter:${it.iterationKey}`,
          {
            ...carryItem(scope),
            containerNodeId: node.id,
            iterationIndex: it.iterationIndex,
            iterationKey: it.iterationKey,
            item: it.item,
            ...(call.once ? { once: `${call.once}:${marks[n]}` } : {}),
            ...(hold ? { held: true } : {}),
          },
          hold,
        );
      }
      kids = await reportsOf(run.id, node.id);
      if (started) kids = await releaseLoop(node, kids);
      return finish(node, await callStep(node, call, { children: kids }));
    };
    /** What a step of any kind says once the stop has cut it off is not its own answer. */
    const unlessCut = (step: Promise<StepResult>): Promise<StepResult> =>
      step.catch((raw: unknown) => {
        throw gone || (closing && isKeptForRestart(raw)) ? keptForRestart("") : raw;
      });
    const exec = async (step: PlanStep, call: never): Promise<StepResult> => {
      const node = by.get(step.id.replace(/#\d+$/, ""));
      if (!node) throw new Error(`The plan has no step ${step.id}.`);
      const given = call as unknown as Call;
      // a round tried again is a new Run, so its steps go by the round's own mark; a step repeated on purpose goes by the engine's
      const c: Call = scope?.once && !given.redone ? { ...given, once: `${scope.once}:${step.id}` } : given;
      try {
        if (node.key === "parallel") return unlessCut(runParallel(node, c));
        if (node.key === "loop") return unlessCut(runLoop(node, c));
        const r = await unlessCut(callStep(node, c, {}));
        return finish(node, r);
      } catch (raw) {
        if (closing && isKeptForRestart(raw)) throw raw; // before the step's own rule for a failure: it did not fail
        const e = refusal(raw);
        if (e !== raw) throw e; // a person who is no longer let in fails the Run whatever the step's own error rule says
        const decided = failureResult(node.onError, e);
        if (decided === "throw" || decided === "retry") throw e;
        if (decided.next !== undefined && !by.has(decided.next)) throw e;
        const given = (e as { given?: unknown } | null)?.given;
        return given === undefined ? decided : { ...decided, given };
      }
    };
    return { plan, exec, opts: { stopping: () => closing } };
  }

  return {
    enqueue,
    /** The Runs the last server left queued or running are driven again. A parent parked on children that already finished is resumed once. */
    async recover(): Promise<number> {
      const ids = (await d.call("runs.interrupted", {})) as string[];
      for (const id of ids) enqueue(id);
      const index = await d.call("automations.child_index", {});
      if (!Array.isArray(index)) return ids.length;
      const byParent = new Map<string, { runId: string }[]>();
      for (const row of index as { runId?: string; parentRun?: string }[]) {
        if (!row?.parentRun || !row.runId) continue;
        const list = byParent.get(row.parentRun) ?? [];
        list.push({ runId: row.runId });
        byParent.set(row.parentRun, list);
      }
      for (const [parentId, kids] of byParent) {
        const got = (await d.call("runs.get", { runId: parentId })) as { run?: { status?: string } };
        if (got?.run?.status !== "waiting") continue;
        const page = (await d.call("runs.steps", { runId: parentId, limit: 500 })) as {
          steps?: { step?: string; state?: string }[];
        };
        const waitingStep = [...(page?.steps ?? [])].reverse().find((s) => s.state === "waiting");
        if (!waitingStep?.step) continue;
        const resolved = await resolve({ id: parentId });
        const base = waitingStep.step.replace(/#\d+$/, "");
        const step = resolved?.plan.find((p) => p.id === waitingStep.step || p.id === base);
        if (!step || (step.key !== "parallel" && step.key !== "loop")) continue;
        let terminal = false;
        for (const k of kids) {
          const g = (await d.call("runs.get", { runId: k.runId })) as { run?: { status?: string } };
          if (g?.run?.status && TERMINAL.has(g.run.status)) terminal = true;
        }
        if (!terminal) continue;
        try {
          await d.call("runs.resume", { runId: parentId, reason: "background" });
        } catch {
          continue;
        }
        enqueue(parentId);
      }
      return ids.length;
    },
    /** The server stops, before anything a step needs is closed: no Run and no step begins, the steps in progress may end, and one still going after `ms` is left open for the next start. */
    close(ms: number): Promise<void> {
      closing = true;
      closed ??= this.settle(ms).then(() => {
        gone = true;
      });
      return closed;
    },
    /** Wait for the drives in flight, but not for ever (a step log makes a half-done Run recoverable). */
    async settle(ms: number): Promise<void> {
      for (const timer of later.values()) clearTimeout(timer);
      later.clear();
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.allSettled([...inflight]),
          new Promise((r) => {
            giveUp = setTimeout(r, ms);
          }),
        ]);
      } finally {
        clearTimeout(giveUp);
      } // a timer left running would hold the process open after shutdown
    },
    resolve,
  };
}
