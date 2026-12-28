// Test harness for the engine handlers: a real in-memory SQLite behind the host's ctx.db guard (engine_* tables only), a recording ctx, a scripted
// stand-in for the capabilities the handlers call (threads.get, tasks.create), and checks against the frozen contract.
import { ProjectionHost } from "../../../kernel/src/store/projection.ts";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import type { RawDb } from "../../../host/src/ctx/db.ts";
import { eventErrors } from "./contract.ts";
import { createEngineRuntime } from "../impl.ts";
import { bindEngine } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import type { EngineOptions } from "../../../agent/src/turn-engine/engine.ts";
import type { OpenSession } from "../../../agent/src/turn-engine/types.ts";

export const NOW = 1_760_000_000_000;
export const TRACE = "0123456789abcdef0123456789abcdef";

export interface Emitted {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
}
export interface Called {
  cap: string;
  input: Record<string, unknown>;
}
export interface ThreadAgentSpec {
  agentId: string;
  mode: "lead" | "listen";
  model?: string;
  provider?: string;
  accountRef?: string;
}
export interface ThreadSpec {
  /** The task a chat belongs to, as the real chat says it. */
  scopeType?: string;
  scopeId?: string;
  threadId: string;
  kind?: string;
  starter?: string;
  agents: ThreadAgentSpec[];
}

export interface HarnessOptions {
  /** Share one database between two harnesses (two hosts on one Space). */
  raw?: RawDb;
  principal?: EngineCtx["principal"];
  threads?: ThreadSpec[];
  /** The accounts and model rows the switch reads (engine.accounts.list, engine.models.list). Absent: they cannot be read. */
  accounts?: Array<{ ref: string; driver: string; status?: string }>;
  modelRows?: Array<{ model: string; provider?: string; allowed: boolean; alias?: string; efforts?: string[]; defaultEffort?: string }>;
  /** The caller may manage AI spend (ai.spend). Default true. */
  manager?: boolean;
  /** tasks.create fails (the tasks module is down). */
  tasksFail?: boolean;
  clock?: { t: number };
}

/** A real in-memory SQLite, opened through the kernel's projection host (modules never import node:sqlite, boundary B2). */
export function openRaw(): RawDb & { tx<T>(fn: () => T): T } {
  const host = ProjectionHost.open({ path: ":memory:", space: "spc_enginetest", projections: [] });
  return {
    all: (sql, ...args) => host.tx.all(sql, ...args),
    run: (sql, ...args) => ({ changes: host.tx.run(sql, ...args).changes }),
    tx: (fn) => {
      host.tx.run("SAVEPOINT harness_batch");
      try {
        const out = fn();
        host.tx.run("RELEASE harness_batch");
        return out;
      } catch (e) {
        host.tx.run("ROLLBACK TO harness_batch");
        host.tx.run("RELEASE harness_batch");
        throw e;
      }
    },
  };
}

/** The same caller, but it is the server that calls, while it runs a turn for them. */
export const asServer = (ctx: EngineCtx): EngineCtx => ({ ...ctx, origin: "engine" });

export function harness(o: HarnessOptions = {}) {
  const raw = o.raw ?? openRaw();
  const clock = o.clock ?? { t: NOW };
  const emitted: Emitted[] = [];
  const called: Called[] = [];
  const threads = new Map((o.threads ?? []).map((t) => [t.threadId, t]));
  let tasks = 0;
  let manager = o.manager !== false;
  let tasksFail = o.tasksFail === true;
  const db = scopedDb("engine", raw, TRACE);
  const ctx: EngineCtx = {
    space: "spc_enginetest",
    principal: o.principal ?? { kind: "person", id: "usr_dana" },
    origin: "user",
    trace: { traceId: TRACE },
    now: () => clock.t,
    db,
    emit(name, subject, payload) {
      emitted.push({ name, subject, payload: payload as Record<string, unknown> });
      return null;
    },
    async call(cap, input) {
      const body = input as Record<string, unknown>;
      called.push({ cap, input: body });
      if (cap === "threads.get") {
        const t = threads.get(String(body["threadId"]));
        if (!t) throw Object.assign(new Error("no such thread"), { error: { code: "validation.not_found" } }); // as the chat answers
        return {
          thread: {
            threadId: t.threadId,
            ...(t.kind === undefined ? {} : { kind: t.kind }),
            ...(t.starter === undefined ? {} : { starter: t.starter }),
            ...(t.scopeType === undefined ? {} : { scopeType: t.scopeType, scopeId: t.scopeId }),
            agents: t.agents,
          },
        };
      }
      // who may choose the lead is the chat's own rule, tested there
      if (cap === "host.hook.call.chat.lead_refusal") return {};
      // whose own an agent is, is the agents module's to say, tested there and in test/assistant-model.others.live.test.ts
      if (cap === "host.hook.call.agents.others_own") return { othersOwn: false };
      // the chat keeps the picked account on its own row; its own tests cover what it writes
      if (cap === "threads.agent.configure") return {};
      if (cap === "engine.accounts.list" && o.accounts)
        return { accounts: o.accounts.map((a) => ({ status: "ok", ...a })) };
      if (cap === "engine.models.list" && o.modelRows) return { models: o.modelRows };
      if (cap === "tasks.create") {
        if (tasksFail) throw new Error("tasks is down");
        return { task: { id: `tsk_card${++tasks}` } };
      }
      throw new Error(`unexpected capability ${cap}`);
    },
    authorize: () => ({ effect: manager ? "allow" : "deny" }),
    log: { warn() {} },
  };
  return {
    /** A person (or whoever `principal` says) who calls by hand. This is the default, so that a protection is tested as the person it stops. */
    ctx,
    /** The server's own call while it runs a turn: only for the calls nobody else may make. */
    get server(): EngineCtx {
      return asServer(ctx);
    },
    raw,
    db,
    emitted,
    called,
    clock,
    advance(ms: number) {
      clock.t += ms;
    },
    setManager(v: boolean) {
      manager = v;
    },
    failTasks(v: boolean) {
      tasksFail = v;
    },
    rows(sql: string, ...args: unknown[]): Record<string, unknown>[] {
      return db.all(sql, ...args) as Record<string, unknown>[];
    },
    named(name: string): Emitted[] {
      return emitted.filter((e) => e.name === name);
    },
    calls(cap: string): Called[] {
      return called.filter((c) => c.cap === cap);
    },
    /** A turn engine on this harness's tables, bound for the handlers. */
    runtime(
      opts: { openSession: OpenSession; holder?: string } & Partial<Omit<EngineOptions, "openSession" | "holder">>,
    ): TurnEngine {
      const { openSession, holder, ...rest } = opts;
      const engine = createEngineRuntime({
        db,
        dev: true,
        holder: holder ?? "host:spc_enginetest",
        openSession,
        now: () => clock.t,
        ...rest,
      });
      bindEngine(engine);
      return engine;
    },
  };
}

export type Harness = ReturnType<typeof harness>;

export { contractErrors, eventErrors } from "./contract.ts";

/** Every event the harness saw conforms to its schema. */
export function assertEventsConform(h: Harness): string[] {
  return h.emitted.flatMap((e) => eventErrors(e.name, e.payload).map((m) => `${e.name}: ${m}`));
}

export function codeOf(err: unknown): string {
  const shaped = err as { error?: { code?: string } } | null;
  return shaped?.error?.code ?? "";
}
