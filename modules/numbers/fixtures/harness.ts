// A real in-memory database behind the module table guard and the generated validators; records and schema are scripted.
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers } from "../impl.ts";
import type { Db, NumbersCtx } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const TRACE = "0123456789abcdef0123456789abcdef";
export const ADMIN = { id: "usr_admin" };
export const BO = { id: "usr_bo" };
/** Someone let into one corner of the Space: not in the company. */
export const GUEST = { id: "usr_guest" };
/** A TV that was let in: it reads as itself. */
export const TV = { id: "svc_tv", kind: "service" as const };

/** The fields a test reads from any numbers answer. */
export interface Answer {
  suggestionId: string;
  known: boolean;
  value?: number;
  meaning?: string;
  asOf?: string;
  ask: string;
  why: string;
}

export interface Who {
  id: string;
  kind?: "person" | "agent" | "service";
  actingFor?: string;
  /** The person whose own message started the turn this agent is in. */
  asked?: string;
  /** Who else reads that chat. */
  alsoReading?: string[];
  origin?: string;
}

export function harness(o: { counts?: (filter: unknown) => number; rows?: unknown[]; openTasks?: Record<string, number> } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  const norm = (a: unknown): unknown => (a === undefined ? null : a);
  const raw: Db = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
  };
  const db = scopedDb("numbers", raw, TRACE);
  const callees: Record<string, (input: { filter?: unknown }) => unknown> = {
    "schema.types.get": () => ({
      type: {
        fields: [
          { key: "fee", type: "money" },
          { key: "warm", type: "boolean" },
        ],
      },
    }),
    "spaces.get": () => ({ space: { timezone: "Asia/Bangkok" } }),
    "records.counts": (i) => ({ count: o.counts ? o.counts(i.filter) : 0 }),
    "records.query": () => ({ rows: o.rows ?? [] }),
    // two pages, so a count that reads only the first is caught
    "tasks.list": (i) => {
      const { assignee, cursor } = i as { assignee?: { id?: string }; cursor?: string };
      const all = o.openTasks?.[assignee?.id ?? ""] ?? 0;
      const first = Math.ceil(all / 2);
      return cursor ? { tasks: Array(all - first).fill({}) } : { tasks: Array(first).fill({}), ...(all > first ? { next: "p2" } : {}) };
    },
  };
  let keys = 0;
  async function call(cap: string, raw0: Record<string, unknown>, who: Who): Promise<Answer> {
    const needsKey = validateInput(cap, 1, raw0).some((m) => m.includes("idempotencyKey"));
    const input = needsKey ? { ...raw0, idempotencyKey: `key_${++keys}` } : raw0;
    const bad = validateInput(cap, 1, input);
    if (bad.length) throw new Error(`${cap} input is invalid: ${bad.join("; ")}`);
    const ctx: NumbersCtx = {
      space: "spc_test",
      principal: { kind: who.kind ?? "person", id: who.id },
      actingFor: who.actingFor,
      thread: who.asked ? "thr_1" : undefined,
      origin: who.origin ?? "user",
      trace: { traceId: TRACE },
      now: () => Date.parse("2026-12-22T05:00:00Z"),
      db,
      emit(name, _subject, payload) {
        const wrong = validateEvent(name, payload);
        if (wrong.length) throw new Error(`${name} payload is invalid: ${wrong.join("; ")}`);
        return {};
      },
      async call(c, i) {
        if (c === "engine.turn.asked_by") return who.asked ? { askedBy: { person: who.asked, messageIds: ["msg_1"], at: 0 } } : {};
        if (c === "threads.get") return { thread: { members: [who.asked, ...(who.alsoReading ?? [])].map((id) => ({ kind: "person", id })) } };
        const f = callees[c];
        if (!f) throw new Error(`unexpected call to ${c}`);
        return f(i as { filter?: unknown });
      },
      // only the guest and the TV are not in the company; only the admin manages it
      mayAll: (people, action) => action.level === "view" || people.every((p) => p === ADMIN.id),
      authorize: (action, resource) => ({
        effect:
          resource.type === "space" && (who.id === GUEST.id || who.id === TV.id)
            ? "deny"
            : action.level === "view" || who.id === ADMIN.id
              ? "allow"
              : "deny",
      }),
    };
    const h = (handlers as Record<string, (ctx: NumbersCtx, input: never) => Promise<unknown>>)[cap]!;
    const result = await h(ctx, input as never);
    const badOut = validateOutput(cap, 1, result);
    if (badOut.length) throw new Error(`${cap} output is invalid: ${badOut.join("; ")}`);
    return result as Answer;
  }
  return { call };
}
