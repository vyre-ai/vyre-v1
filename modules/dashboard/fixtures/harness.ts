// A real in-memory database behind the module table guard and the generated validators; the Space and who manages it are scripted.
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers } from "../impl.ts";
import type { DashboardCtx, Db, Page } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const TRACE = "0123456789abcdef0123456789abcdef";
export const ADMIN = { id: "usr_admin" };
export const BO = { id: "usr_bo" };
export const GUEST = { id: "usr_guest" };

/** The fields a test reads from any dashboard answer. */
export interface Answer {
  ok?: boolean;
  draftAt?: number;
  page?: Page;
  mine: boolean;
  canPublish: boolean;
  zone: string;
}

export interface Who {
  id: string;
  kind?: "person" | "agent";
  actingFor?: string;
  /** The person whose own message started the turn this agent is in. */
  asked?: string;
  /** Who else reads that chat. */
  alsoReading?: string[];
  origin?: string;
}

export function harness(o: { zone?: unknown } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  const norm = (a: unknown): unknown => (a === undefined ? null : a);
  const raw: Db = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
  };
  const db = scopedDb("dashboard", raw, TRACE);
  const events: Array<{ name: string; payload: unknown }> = [];
  let keys = 0;
  async function call(cap: string, raw0: Record<string, unknown>, who: Who): Promise<Answer> {
    const needsKey = validateInput(cap, 1, raw0).some((m) => m.includes("idempotencyKey"));
    const input = needsKey ? { ...raw0, idempotencyKey: `key_${++keys}` } : raw0;
    const bad = validateInput(cap, 1, input);
    if (bad.length) throw new Error(`${cap} input is invalid: ${bad.join("; ")}`);
    const ctx: DashboardCtx = {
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
        events.push({ name, payload });
        return {};
      },
      async call(c) {
        if (c === "engine.turn.asked_by") return who.asked ? { askedBy: { person: who.asked, messageIds: ["msg_1"], at: 0 } } : {};
        if (c === "threads.get") return { thread: { members: [who.asked, ...(who.alsoReading ?? [])].map((id) => ({ kind: "person", id })) } };
        // the lists this person may open: only an admin sees "salary"
        if (c === "schema.describe") return { types: [{ key: "customer" }, ...(who.id === ADMIN.id ? [{ key: "salary" }] : [])] };
        if (c !== "spaces.get") throw new Error(`unexpected call to ${c}`);
        return { space: { timezone: "zone" in o ? o.zone : "Asia/Bangkok" } };
      },
      mayAll: (people, action) => (action.level === "view" ? !people.includes(GUEST.id) : people.every((p) => p === ADMIN.id)),
      authorize: () => ({ effect: who.id === ADMIN.id ? "allow" : "deny" }),
    };
    const h = (handlers as Record<string, (ctx: DashboardCtx, input: never) => Promise<unknown>>)[cap]!;
    const result = await h(ctx, input as never);
    const badOut = validateOutput(cap, 1, result);
    if (badOut.length) throw new Error(`${cap} output is invalid: ${badOut.join("; ")}`);
    return result as Answer;
  }
  const sharedRows = (): number => db.all("SELECT version FROM dashboard_shared").length;
  return { call, events, sharedRows };
}
