// The real watchdog handlers on a real SQLite database behind the host's table guard. Inputs, outputs and events go through the generated validators. Who may read what is scripted per person,
// and every read and every notice is kept, so a test can say as whom a rule was read and who was told.
import { readFileSync } from "node:fs";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { registry } from "../../../generated/registry.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers } from "../impl.ts";
import { watching } from "../handlers/watch.ts";
import { setWatchdogHost } from "../host.ts";
import type { Db, WatchdogCtx } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const migration = readFileSync(new URL("../migrations/0001_watchdog.sql", import.meta.url), "utf8");
const TRACE = "0123456789abcdef0123456789abcdef";
/** Wednesday 16 December 2026, 10:00 in Phuket */
export const NOW = Date.UTC(2026, 11, 16, 3);
export const HOUR = 3_600_000;
export const ME = "usr_ilian",
  ALINA = "usr_alina",
  ADMIN = "usr_admin";
export const CALLS = "prj_calls",
  CHAT = "thr_calls";

export interface Who {
  id: string;
  kind?: string;
  origin?: string;
  forAgent?: string; thread?: string;
}
export interface Notice {
  to: string;
  kind: string;
  body: string;
  data: { title: string };
  subject?: { type: string; id: string };
}

export function harness() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const norm = (a: unknown): unknown => (a === undefined ? null : a);
  const db: Db = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
  };
  const world = {
    now: NOW,
    /** who may edit the project, who may only look, and who is in the chat */
    editors: [ME, ADMIN],
    viewers: [ALINA],
    inChat: [ME, ALINA],
    /** what the chat is about */
    chatScope: { scopeType: "project", scopeId: CALLS } as { scopeType?: string; scopeId?: string },
    /** real money in millionths, each with its moment and chat */
    spent: [] as { at: number; micros: number; thread?: string }[],
    /** spending of chats the reader cannot see by name */
    others: 0,
    /** tools that did not report their price, and whether the Space's total holds all of its money */
    unknown: [] as { tool: string; count: number }[],
    whole: true,
    openTasks: 0,
    lateTasks: 0,
    reads: [] as { person: string; cap: string }[],
    notices: [] as Notice[],
    noticesFail: false,
    /** only the notice with this title does not go out */
    failTitle: "",
    /** run while a rule is being read, as another call would */
    whileReading: null as null | (() => Promise<unknown>),
  };
  const sees = (p: string): boolean => world.editors.includes(p) || world.viewers.includes(p);
  const refuse = (): never => {
    throw new Error("refused");
  };
  const thread = (person: string, id: string) =>
    id === CHAT && world.inChat.includes(person) ? { thread: { threadId: id, projectId: CALLS, ...world.chatScope } } : id === "thr_own" ? { thread: { threadId: id } } : refuse();
  setWatchdogHost({
    async readAs(_ctx, { person }, cap, raw) {
      world.reads.push({ person, cap });
      const meanwhile = world.whileReading;
      world.whileReading = null;
      await meanwhile?.();
      const input = raw as { from?: number; to?: number; projectId?: string; threadId?: string; taskId?: string };
      const bad = validateInput(cap, 1, raw);
      if (bad.length) throw new Error(`${cap}: ${bad.join("; ")}`);
      const rows = world.spent.filter((s) => s.at >= (input.from ?? 0) && s.at <= (input.to ?? Infinity));
      const sum = (l: typeof rows): number => l.reduce((n, s) => n + s.micros, 0);
      if (cap === "spaces.get") return { space: { timezone: "Asia/Bangkok" } };
      if (cap === "threads.get") return thread(person, input.threadId!);
      if (cap === "goals.get") return { goal: { projectId: "prj_other" } };
      if (cap === "goals.of_task") return input.taskId === "tsk_other" ? { projectId: "prj_other" } : {};
      if (cap === "engine.spend.by_space") return person === ADMIN ? { totalMicros: sum(rows), unknownCount: world.unknown, whole: world.whole } : refuse();
      if (!sees(person)) return refuse();
      if (cap === "projects.get") return { project: { openTasks: world.openTasks, lateTasks: world.lateTasks } };
      if (cap === "engine.spend.by_project") {
        const mine = sum(rows.filter((s) => s.thread === CHAT));
        return { totalMicros: sum(rows), otherMicros: world.others, byThread: mine ? [{ threadId: CHAT, micros: mine }] : [], unknownCount: world.unknown };
      }
      throw new Error(`unexpected read of ${cap}`);
    },
  });

  let keys = 0;
  let events: { name: string; opts?: { vis?: string } | undefined }[] = [];
  const ctxFor = (cap: string | null, who: Who): WatchdogCtx => ({
    space: "spc_test",
    principal: { kind: who.kind ?? "person", id: who.id },
    ...(who.origin ? { origin: who.origin } : {}),
    ...(who.forAgent ? { forAgent: who.forAgent } : {}),
    ...(who.thread ? { thread: who.thread } : {}),
    trace: { traceId: TRACE, spanId: "0123456789abcdef" },
    now: () => world.now,
    db: scopedDb("watchdog", db, TRACE),
    authorize: (a, r) => {
      const yes = r.type === "space" ? who.id === ADMIN && a.perm === "console.access" : r.id === CALLS && (a.level === "edit" ? world.editors.includes(who.id) : sees(who.id));
      return { effect: yes ? "allow" : "deny" };
    },
    emit(name, _subject, payload, opts) {
      if (!(registry.capabilities.find((c) => c.name === cap)?.emits as readonly string[] | undefined)?.includes(name)) throw new Error(`${cap} does not declare ${name}`);
      const bad = validateEvent(name as Parameters<typeof validateEvent>[0], payload);
      if (bad.length) throw new Error(`${name}: ${bad.join("; ")}`);
      events.push({ name, opts });
      return {};
    },
    async call(c, input) {
      if (c === "threads.get") return thread(who.id, (input as { threadId: string }).threadId);
      if (c === "access.principals.get") return { principal: { name: "Dana" } };
      if (c === "notifications.send" && !world.noticesFail && (input as Notice).data.title !== world.failTitle) return void world.notices.push(input as Notice);
      throw new Error(`unexpected call to ${c}`);
    },
    log: { warn: () => {} },
  });

  return {
    world,
    get events() {
      return events;
    },
    async call(cap: string, input: Record<string, unknown>, who: Who | string = ME): Promise<any> { // standard-ok: a test reads answers loosely
      events = [];
      const h = (handlers as Record<string, (ctx: WatchdogCtx, input: unknown) => Promise<unknown>>)[cap];
      if (!h) throw new Error(`no handler for ${cap}`);
      const full = cap === "watchdog.rules.list" ? input : { ...input, idempotencyKey: `key_${++keys}` };
      const bad = validateInput(cap, 1, full);
      if (bad.length) throw new Error(`${cap} input: ${bad.join("; ")}`);
      const out = await h(ctxFor(cap, typeof who === "string" ? { id: who } : who), full);
      const badOut = validateOutput(cap, 1, out);
      if (badOut.length) throw new Error(`${cap} output: ${badOut.join("; ")}`);
      return out;
    },
    look: () => watching.periodic["watchdog.watch"]!.run(ctxFor(null, { id: "system", kind: "system" })),
  };
}
export const failed = (p: Promise<unknown>): Promise<string | undefined> =>
  p.then(
    () => undefined,
    (e: unknown) => (e as { error?: { code?: string } } | null)?.error?.code ?? String(e),
  );
