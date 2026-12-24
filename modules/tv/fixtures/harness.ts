// A real in-memory database behind the module table guard and the generated validators; the numbers engine, the Space and who manages it are scripted.
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers } from "../impl.ts";
import type { Db, TvCtx } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const TRACE = "0123456789abcdef0123456789abcdef";
export const ADMIN = { id: "usr_admin" };
export const BO = { id: "usr_bo" };
export const GUEST = { id: "usr_guest" };

export const HOST = { id: "svc_host", kind: "service" as const };

export interface Who {
  id: string;
  kind?: "person" | "agent" | "service";
  actingFor?: string;
  origin?: string;
}
export interface Asked {
  name: string;
  from?: string;
  to?: string;
  by: string;
}
export interface Answer {
  code: string;
  secret: string;
  state: string;
  by?: string;
  screens: Array<{ id: string; since: number }>;
  ok: boolean;
  id: string;
  today: string;
  canChange: boolean;
  slides: Array<Record<string, unknown> & { id: string; figure?: Record<string, unknown> }>;
}

export function harness(o: { numbers?: (a: Asked) => Record<string, unknown>; now?: string; zone?: string; keeper?: string } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  const norm = (a: unknown): unknown => (a === undefined ? null : a);
  const raw: Db = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
  };
  const db = scopedDb("tv", raw, TRACE);
  const asked: Asked[] = [];
  let keys = 0;
  let later = 0;
  let demoted = false;
  async function call(cap: string, raw0: Record<string, unknown>, who: Who = ADMIN): Promise<Answer> {
    const needsKey = validateInput(cap, 1, raw0).some((m) => m.includes("idempotencyKey"));
    const input = needsKey ? { ...raw0, idempotencyKey: `key_${++keys}` } : raw0;
    const bad = validateInput(cap, 1, input);
    if (bad.length) throw new Error(`${cap} input is invalid: ${bad.join("; ")}`);
    const ctx: TvCtx = {
      space: "spc_test",
      principal: { kind: who.kind ?? "person", id: who.id },
      actingFor: who.actingFor,
      origin: who.origin ?? "user",
      trace: { traceId: TRACE },
      now: () => Date.parse(o.now ?? "2026-12-22T05:00:00Z") + later,
      db,
      emit(name, _subject, payload) {
        const wrong = validateEvent(name, payload);
        if (wrong.length) throw new Error(`${name} payload is invalid: ${wrong.join("; ")}`);
        return {};
      },
      async call(c, i) {
        if (c === "spaces.get") return { space: { timezone: o.zone ?? "Asia/Bangkok" } };
        // no number is defined here unless a test names who keeps it, so no list is named
        if (c === "numbers.get") return o.keeper ? { number: { meaning: { keeper: o.keeper, rule: { kind: "typed" } } } } : {};
        if (c === "access.tv_lists") return {};
        if (c === "agents.exists") return { exists: (i as { agentId: string }).agentId.startsWith("agt_") };
        if (c !== "numbers.value") throw new Error(`unexpected call to ${c}`);
        const a = { ...(i as Omit<Asked, "by">), by: who.id };
        asked.push(a);
        return o.numbers?.(a) ?? { known: false, ask: `I don't know "${a.name}" yet. Where does this number live?` };
      },
      authorize: () => ({ effect: who.id === ADMIN.id ? "allow" : "deny" }),
      mayAll: (people, action) =>
        action.perm === "policy.manage" ? people.every((p) => p === ADMIN.id && !demoted) : !people.includes(GUEST.id),
    };
    const h = (handlers as Record<string, (ctx: TvCtx, input: never) => Promise<unknown>>)[cap]!;
    const result = await h(ctx, input as never);
    const badOut = validateOutput(cap, 1, result);
    if (badOut.length) throw new Error(`${cap} output is invalid: ${badOut.join("; ")}`);
    return result as Answer;
  }
  const advance = (ms: number): void => void (later += ms);
  const rows = (sql: string): unknown[] => raw.all(sql);
  const demoteAdmin = (): void => void (demoted = true);
  return { call, asked, advance, rows, demoteAdmin };
}
