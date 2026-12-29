// The engine's turns, mirrored into the Run tree (r42-runtime slice 1b). Every turn this engine runs is one node: a turn of a chat is kind `turn`, a turn of a helper's thread is kind `helper` under the turn that started it,
// a crew job's is `crew`. The node is made at the turn's first phase (idempotent by `turn:<turnId>`, so a missing "started" is made up by whichever phase comes first), moved at each phase, and the turn's tokens are
// written once as a usage event. Nothing here can stop or slow a turn: a call that fails is logged and the next phase repairs the node.
// DECISION: the mirror reads nothing the engine does not already hold (the turn row) except the thread's kind, title and parent, asked once per thread from threads.get and kept.
import { AI_PAUSED, GOAL_BUDGET, GOAL_BUDGET_BUSY } from "../../lib/words/failure.ts";
import { stepWords } from "../../lib/plain-words.ts";
import { costOf } from "./turn-cost.ts";
import type { TurnRow } from "../../agent/src/turn-engine/types.ts";
import { safeReason } from "../../lib/engine-said.ts";

export type Phase = "started" | "waiting" | "completed" | "failed" | "cancelled";
interface Extra {
  code?: string | undefined;
  message?: string | undefined;
  reason?: string | undefined;
  /** a parked turn: the approval task it waits on, or the Run it waits for */
  taskId?: string | undefined;
  runId?: string | undefined;
  /** the tool the held call was for, to say what it asks to do */
  tool?: string | undefined;
  /** a failed try whose work goes on by itself at this time (a full AI plan, or a goal's budget) */
  waits?: number | undefined;
}
/** What sleeping work waits for, when it is not the AI plan. */
const WAITS_FOR: Readonly<Record<string, string>> = { [GOAL_BUDGET]: "more budget", [GOAL_BUDGET_BUSY]: "other work to finish", [AI_PAUSED]: "AI to be resumed" };
type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;
export interface MirrorHost {
  call: Call;
  /** an agent's name in words, for the row */
  nameOf?: ((agentId: string) => Promise<string | undefined>) | undefined;
  /** the turn whose node this turn goes on under: itself, or the first try of work that waited for a full AI plan */
  firstTry?: ((turnId: string) => string) | undefined;
  log?: ((msg: string, attrs?: Record<string, unknown>) => void) | undefined;
  /** the routine's run that woke this turn, if one did: the two are one piece of work, and whoever counts work must be able to tell */
  runOf?: ((threadId: string, qseq: number) => string | undefined) | undefined;
}
interface ThreadFacts {
  kind: string;
  starter?: string;
  title?: string;
  parentThreadId?: string;
}

/** Which node kind a turn of this kind of thread is. */
export function nodeKindOf(threadKind: string): "turn" | "helper" | "crew" {
  if (threadKind === "helper") return "helper";
  if (threadKind === "crew") return "crew";
  return "turn";
}

/** What the mirror needs of a turn: a lost turn (a host that died under it) is not in the engine's rows, so it is known by these alone. */
export type TurnFacts = Pick<TurnRow, "id" | "threadId" | "agentId"> &
  Partial<Pick<TurnRow, "asker" | "model" | "tokensIn" | "tokensOut" | "info" | "qseq">>;

/** What a held call asks to do, in words: the plain line for a file, command or web step, else the tool's own name made readable ("Mail send"). */
function askWhat(tool: string): string {
  const w = stepWords(tool);
  if (w !== "Using a tool") return w;
  const t = tool
    .replace(/^mcp__.+?__/, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return t === "" ? "A step" : t.charAt(0).toUpperCase() + t.slice(1);
}

export function createNodeMirror(h: MirrorHost) {
  const facts = new Map<string, ThreadFacts | null>();
  const chain = new Map<string, Promise<void>>();
  const agentNames = new Map<string, string | undefined>();
  const nodeOf = new Map<string, string>(); // turn id to node id; a restart asks the start call again, which answers the same node

  async function threadFacts(threadId: string, asker: string): Promise<ThreadFacts | null> {
    if (facts.has(threadId)) return facts.get(threadId) ?? null;
    try {
      const r = (await h.call("threads.get", { threadId }, asker === "" ? undefined : asker)) as
        | { thread?: Record<string, unknown> }
        | undefined;
      const t = r?.thread ?? (r as Record<string, unknown> | undefined);
      const f: ThreadFacts | null = t
        ? {
            kind: typeof t["kind"] === "string" ? (t["kind"] as string) : "chat",
            ...(typeof t["starter"] === "string" ? { starter: t["starter"] as string } : {}),
            ...(typeof t["title"] === "string" ? { title: t["title"] as string } : {}),
            ...(typeof t["parentThreadId"] === "string" ? { parentThreadId: t["parentThreadId"] as string } : {}),
          }
        : null;
      if (facts.size > 2000) facts.delete(facts.keys().next().value as string);
      facts.set(threadId, f);
      return f;
    } catch {
      return null; // not cached: asked again at the next phase
    }
  }

  const told = new Map<string, { i: number; o: number }>(); // what of a turn's use the node has been told, so each call adds only its own
  const accounted = new Set<string>();
  async function usage(id: string, turn: TurnFacts): Promise<void> {
    // whose money this turn spends, said once: a limit on it can then be raised by whoever may spend that money
    const acct = turn.info?.account;
    if (acct && !accounted.has(turn.id)) {
      accounted.add(turn.id);
      if (accounted.size > 2000) accounted.delete(accounted.values().next().value as string);
      await h.call("runs.node.event", {
        runId: id,
        type: "account",
        key: `acct:${turn.id}`,
        actor: turn.agentId,
        payload: { space: acct.shared === true || acct.spaceKey === true },
      });
    }
    const i = turn.tokensIn ?? 0;
    const o = turn.tokensOut ?? 0;
    const was = told.get(turn.id) ?? { i: 0, o: 0 };
    if (i <= was.i && o <= was.o) return;
    told.set(turn.id, { i, o });
    if (told.size > 2000) told.delete(told.keys().next().value as string);
    const di = Math.max(0, i - was.i);
    const dout = Math.max(0, o - was.o);
    let usd = 0;
    try {
      const c = turn.model ? costOf({ model: turn.model, tokensIn: di, tokensOut: dout }) : undefined;
      if (c && (c.source === "catalog" || c.source === "reported") && c.micros) usd = c.micros;
    } catch {
      /* no price: tokens only */
    }
    await h.call("runs.node.event", {
      runId: id,
      type: "usage",
      key: `u:${turn.id}:${i}:${o}`,
      actor: turn.agentId,
      payload: { tokensIn: di, tokensOut: dout, ...(usd > 0 ? { usdMicros: usd } : {}) },
    });
  }

  /** Read as the person the work is for: a private agent answers its own person, and a read as the server is refused (rc.43), which dropped the limits from the record and let what was made of the work start without them. */
  async function toolLimits(
    agentId: string,
    asker: string,
  ): Promise<{ tools: { allowed: string[]; denied: string[] } } | { toolsUnknown: true } | undefined> {
    try {
      const a = (await h.call("agents.get", { agentId }, asker)) as {
        agent?: { toolsAllowed?: unknown; toolsDenied?: unknown };
      } | null;
      if (!a?.agent) return { toolsUnknown: true };
      const list = (v: unknown): string[] =>
        Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
      const allowed = list(a?.agent?.toolsAllowed);
      const denied = list(a?.agent?.toolsDenied);
      return allowed.length + denied.length > 0 ? { tools: { allowed, denied } } : undefined;
    } catch (err) {
      h.log?.("an agent's tool limits could not be read, so the node says they are unknown", {
        agentId,
        error: err instanceof Error ? err.message : String(err),
      });
      return { toolsUnknown: true }; // the node is made all the same, saying the limits are unknown (nothing recorded would mean "no limits"): a save or a re-run reads them again and refuses if it still cannot
    }
  }

  /** The next try of work that waited: its node runs again. False when a pause or a limit above it holds the node. */
  async function wakeNode(id: string, attempt: number, status: string): Promise<boolean> {
    let at = status;
    if (at === "waiting")
      at = (
        (await h.call("runs.node.move", { runId: id, attempt, to: "queued", why: "woke" })) as {
          node: { status: string };
        }
      ).node.status;
    if (at === "queued") {
      try {
        await h.call("runs.node.move", { runId: id, attempt, to: "running", why: "claimed" });
        return true;
      } catch (err) {
        h.log?.("work that waited could not be shown as running again", {
          runId: id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return at === "running";
  }

  async function one(turn: TurnFacts, phase: Phase, extra: Extra): Promise<void> {
    const f = await threadFacts(turn.threadId, turn.asker ?? "");
    const asker = turn.asker ?? f?.starter;
    if (!asker) return; // no person to own it: nothing to show
    const kind = nodeKindOf(f?.kind ?? "chat");
    if (!agentNames.has(turn.agentId))
      agentNames.set(turn.agentId, await h.nameOf?.(turn.agentId).catch(() => undefined));
    const who = agentNames.get(turn.agentId);
    // what the agent's tools were limited to when the work began, so what is made of it later (saved as an agent, started again) has the same limits and says so truthfully; an agent with no limits has none to record
    const policy = phase === "started" ? await toolLimits(turn.agentId, asker) : undefined;
    // asked here, after a wait, because a routine writes down which turn it woke only after the turn has begun
    const forRun = turn.qseq === undefined ? undefined : h.runOf?.(turn.threadId, turn.qseq);
    const first = h.firstTry?.(turn.id) ?? turn.id;
    const started = (await h.call("runs.node.start", {
      kind,
      owner: asker,
      threadId: turn.threadId,
      whoKind: "agent",
      whoId: turn.agentId,
      ...(turn.model ? { model: turn.model } : {}),
      ...(policy ? { policy } : {}),
      ...(who ? { whoName: who } : {}),
      ...(f?.title && kind !== "turn" ? { name: f.title } : {}),
      ...(kind !== "turn" && f?.parentThreadId ? { parentThread: f.parentThreadId } : {}),
      ...(forRun ? { origin: { forRun } } : {}),
      idemKey: `turn:${first}`,
      // a helper that was told to wait for others has its node already, queued: its first turn is that node
      ...(kind === "helper" ? { adoptKey: `helper:${turn.threadId}` } : {}),
      running: true,
    })) as { node: { id: string; status: string; attempt: number } };
    const id = started.node.id;
    const attempt = started.node.attempt;
    nodeOf.set(turn.id, id);
    const goesOn = first !== turn.id && phase !== "cancelled" ? await wakeNode(id, attempt, started.node.status) : true;
    if (phase === "started") return;
    if (phase === "failed" && extra.waits !== undefined) {
      if (goesOn)
        await h.call("runs.node.move", {
          runId: id,
          attempt,
          to: "waiting",
          why: "slept",
          wake: { kind: "time", label: WAITS_FOR[extra.code ?? ""] ?? "the AI plan to be free", dueAt: extra.waits },
        });
      return;
    }
    // a limit above it kept the node from running again though its turn ran: it is closed, never left open for ever
    if (!goesOn && phase === "completed") {
      await usage(id, turn);
      await h.call("runs.node.move", { runId: id, attempt, to: "stopped", why: "stopped", stopReason: "limit" });
      return;
    }
    if (phase === "waiting") {
      const wake = extra.runId
        ? { kind: "child", label: "what it is waiting for", on: { run: extra.runId } }
        : { kind: "person", label: "your answer", ...(extra.taskId ? { on: { task: extra.taskId } } : {}) };
      await h.call("runs.node.move", { runId: id, attempt, to: "waiting", why: "slept", wake });
      if (extra.taskId)
        await h.call("runs.node.event", {
          runId: id,
          type: "need",
          key: `need:${extra.taskId}`,
          payload: {
            requestId: extra.taskId,
            what: extra.tool ? askWhat(extra.tool) : "A step",
            why: "It needs your yes before it goes ahead.",
          },
        });
      return;
    }
    if (phase === "completed") {
      await usage(id, turn); // what is left that no model call told on its way (all of it, for an engine that reports once)
      await h.call("runs.node.move", { runId: id, attempt, to: "succeeded", why: "done" });
      return;
    }
    if (phase === "failed") {
      await h.call("runs.node.move", {
        runId: id,
        attempt,
        to: "failed",
        why: "failed",
        error: {
          code: extra.code ?? "turn_failed",
          message: extra.message ? safeReason(extra.code, extra.message).slice(0, 500) : "The turn did not finish.",
        },
      });
      return;
    }
    // a turn paused at a safe point keeps its place: its node is paused, not stopped
    if (extra.reason === "paused") {
      await h.call("runs.node.move", { runId: id, attempt, to: "paused", why: "budget" });
      return;
    }
    await h.call("runs.node.move", {
      runId: id,
      attempt,
      to: "stopped",
      why: "stopped",
      ...(extra.reason ? { stopReason: extra.reason } : {}),
    });
  }

  return {
    /** A model call of a turn reported its use: the node is told what that call added. */
    usage(turn: TurnFacts): Promise<void> {
      const prev = chain.get(turn.id) ?? Promise.resolve();
      const next = prev
        .then(async () => {
          await one(turn, "started", {}); // makes the node if it is not there yet (the same call a first phase makes)
          const id = nodeOf.get(turn.id);
          if (id) await usage(id, turn);
        })
        .catch((err: unknown) => {
          h.log?.("a turn's use could not be told to the run tree", {
            turnId: turn.id,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      chain.set(turn.id, next);
      return next;
    },
    /** The node of a turn this process has seen, if any. */
    nodeFor: (turnId: string): string | undefined => nodeOf.get(turnId),
    /** Mirror one phase of a turn. Phases of one turn run in order; a failure is logged, never thrown. */
    turn(turn: TurnFacts, phase: Phase, extra: Extra = {}): Promise<void> {
      const prev = chain.get(turn.id) ?? Promise.resolve();
      const next = prev
        .then(() => one(turn, phase, extra))
        .catch((err: unknown) => {
          h.log?.("a turn could not be mirrored into the run tree", {
            turnId: turn.id,
            phase,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      chain.set(turn.id, next);
      if (phase !== "started" && phase !== "waiting")
        void next.then(() => {
          if (chain.get(turn.id) === next) chain.delete(turn.id);
          nodeOf.delete(turn.id);
        });
      return next;
    },
  };
}
export type NodeMirror = ReturnType<typeof createNodeMirror>;
