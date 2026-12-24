// A real in-memory database behind the module table guard and the generated validators; records and schema are scripted.
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers } from "../impl.ts";
import type { Db, NumbersCtx } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const TRACE = "0123456789abcdef0123456789abcdef";
export const ADMIN = { id: "usr_admin" };
export const BO = { id: "usr_bo" };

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
  kind?: "person" | "agent";
  actingFor?: string;
  origin?: string;
}

export function harness(o: { counts?: (filter: unknown) => number; rows?: unknown[] } = {}) {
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
        const f = callees[c];
        if (!f) throw new Error(`unexpected call to ${c}`);
        return f(i as { filter?: unknown });
      },
      // everyone here is in the company; only the admin manages it
      authorize: (action) => ({ effect: action.level === "view" || who.id === ADMIN.id ? "allow" : "deny" }),
    };
    const h = (handlers as Record<string, (ctx: NumbersCtx, input: never) => Promise<unknown>>)[cap]!;
    const result = await h(ctx, input as never);
    const badOut = validateOutput(cap, 1, result);
    if (badOut.length) throw new Error(`${cap} output is invalid: ${badOut.join("; ")}`);
    return result as Answer;
  }
  return { call };
}
