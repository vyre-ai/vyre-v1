// A real SQLite database (node:sqlite, in memory) behind the same table guard the host uses for ctx.db, plus a ctx that checks what the invoke pipeline checks:
// inputs, outputs and event payloads against the generated validators, and that a capability emits only events it declares. `runs` is a small stand-in for the runs module.
import { readdirSync, readFileSync } from "node:fs";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { mintId } from "../../../lib/ids.ts";
import { registry } from "../../../generated/registry.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers } from "../impl.ts";
import type { AutoCtx, Db } from "../projections.ts";
import { NOW } from "./seed.ts";
import type { Caller } from "./seed.ts";

// Boundary B2 keeps the node:sqlite module out of the import lines of modules: only the host builds a ctx and opens databases.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const migrationDir = new URL("../migrations/", import.meta.url);
const migration = readdirSync(migrationDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(new URL(name, migrationDir), "utf8"))
  .join("\n");
export const TRACE = "0123456789abcdef0123456789abcdef";
const IDEM_KEYED = new Set([
  "automations.create",
  "automations.make_personal_copy",
  "automations.run",
  "automations.fire",
  "automations.groups.create",
  "automations.templates.use",
]);

const ACCOUNT_TYPES = [
  "mailbox",
  "number",
  "connection",
  "file",
  "record",
  "calendar",
  "form",
  "thread",
  "agent",
  "computer",
];
/**
 * The fixture world answers like the product for the things a step names: a thing whose id names a person (mbx_alice..., con_bob...) is that person's own and no one else's; any other is the Space's and
 * every member may use it. Anything that is not such a thing is denied. A test that needs another answer passes its own `authorize`.
 */
export const fixtureMayUse = (who: { id: string }, resource: { type: string; id?: string | null }): boolean => {
  if (!ACCOUNT_TYPES.includes(resource.type)) return false;
  const id = resource.id ?? "";
  const owner = /alice/.test(id) ? "usr_alice" : /bob/.test(id) ? "usr_bob" : null;
  return owner === null || owner === who.id;
};

export interface Ev {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
  id: string;
}
export interface CallLog {
  cap: string;
  input: any;
} // eslint-disable-line @typescript-eslint/no-explicit-any
type Authorize = (
  who: { id: string },
  action: { perm: string | null; level: string },
  resource: { type: string; id: string | null },
) => boolean;
type Callee = (input: any, who: { id: string }) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface HarnessOptions {
  now?: number;
  /** the kernel's answer for view/manage on automations held through a role or grant; the default denies */
  authorize?: Authorize;
  /** a thing the door closes to this person; without it everybody may open everything, except an automation, which authorize answers for */
  closed?: (who: string, resource: { type: string; id: string | null }) => boolean;
  /** does everybody see all of a record that the agent knows of it (AutoCtx.nothingMissing)? The default says yes */
  nothingMissing?: NonNullable<AutoCtx["nothingMissing"]>;
  /** everybody in the company; a function that throws while that is not known */
  everyone?: () => readonly string[];
  calls?: Record<string, Callee>;
  /** the host's field rule for a person and a record (ctx.recordFieldGate); the default ctx has none, as a hand-built one */
  recordFieldGate?: (
    person: string,
    type: string,
    recordId: string,
    opts?: { deleted?: boolean },
  ) => Promise<((field: string) => boolean) | null | "later">;
}

export interface FakeRun {
  id: string;
  kind: string;
  status: string;
  owner: string;
  subject?: { type: string; id: string };
  definitionVersion?: number;
  parentRun?: string;
  startedAt: number;
}

const norm = (a: unknown): unknown => (a === undefined ? null : a);

export function harness(o: HarnessOptions = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const raw: Db = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
  };
  let clock = o.now ?? NOW;
  let events: Ev[] = [];
  const all: Ev[] = [];
  const calls: CallLog[] = [];
  const runs: FakeRun[] = [];
  const byKey = new Map<string, string>();
  const calleeMap: Record<string, Callee> = { ...(o.calls ?? {}) };
  /** Every Vault handle a test has sent in an input (the item part, #Name). */
  const named = new Set<string>();
  const nameHandles = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.match(/#[A-Za-z_][A-Za-z0-9_]*/g) ?? []) named.add(m);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) nameHandles(x);
      return;
    }
    if (v && typeof v === "object") for (const x of Object.values(v)) nameHandles(x);
  };
  const authorize: Authorize = o.authorize ?? ((who, _action, resource) => fixtureMayUse(who, resource));
  const emitsOf = (cap: string | null): Set<string> =>
    cap === null
      ? new Set(registry.events.filter((e) => e.name.startsWith("automation.")).map((e) => e.name))
      : new Set(registry.capabilities.find((c) => c.name === cap)?.emits ?? []);

  // the part of the runs module Automations use: start (idempotent by key), list by subject, stop, retry
  const fakeRuns: Record<string, Callee> = {
    "runs.start": (i) => {
      const have = byKey.get(i.idempotencyKey);
      if (have) return { runId: have };
      const id = `run_t${runs.length + 1}`;
      runs.push({
        id,
        kind: i.kind,
        status: "queued",
        owner: i.owner,
        subject: i.subject,
        definitionVersion: i.definitionVersion,
        parentRun: i.parentRun,
        startedAt: clock,
      });
      byKey.set(i.idempotencyKey, id);
      return { runId: id };
    },
    "runs.list": (i) => {
      const rows = runs.filter(
        (r) =>
          (!i.subject || (r.subject?.type === i.subject.type && r.subject.id === i.subject.id)) &&
          (!i.statuses || i.statuses.includes(r.status)) &&
          (!i.kinds || i.kinds.includes(r.kind)),
      );
      return {
        runs: rows
          .slice()
          .reverse()
          .slice(0, i.limit ?? 50),
        total: rows.length,
      };
    },
    "runs.steps": () => ({ steps: [] }),
    "runs.stop": (i) => {
      const r = runs.find((x) => x.id === i.runId);
      if (r) r.status = "stopped";
      return { run: r };
    },
    "runs.retry": (i) => {
      const old = runs.find((x) => x.id === i.runId)!;
      const id = `run_t${runs.length + 1}`;
      runs.push({ ...old, id, status: "queued", parentRun: old.id, startedAt: clock });
      return { runId: id };
    },
  };

  function ctxFor(cap: string | null, who: Caller): AutoCtx {
    const allowed = emitsOf(cap);
    return {
      space: "spc_test",
      principal: { kind: who.kind ?? "person", id: who.id },
      ...(who.actingFor ? { actingFor: who.actingFor } : {}),
      ...(who.thread ? { thread: who.thread } : {}),
      ...(who.callerCap ? { callerCap: who.callerCap } : {}),
      ...(who.run ? { run: who.run } : {}),
      origin: (who as { origin?: string }).origin ?? "user", // a call as from the app, as the gateway makes it
      ...((({ depth, forwarded }) => ({ ...(depth ? { depth } : {}), ...(forwarded ? { forwarded } : {}) }))(who as { depth?: number; forwarded?: boolean })), // a call another module makes or passes on
      trace: { traceId: TRACE },
      now: () => clock,
      db: scopedDb("automations", raw, TRACE),
      baseUrl: "https://acme.example.com",
      emit(name, subject, payload) {
        if (!allowed.has(name)) throw new Error(`${cap ?? "the consumer"} emitted ${name}, which it does not declare`);
        const bad = validateEvent(name, payload);
        if (bad.length) throw new Error(`${name} payload is invalid: ${bad.join("; ")}`);
        const ev: Ev = { name, subject, payload: payload as Record<string, unknown>, id: mintId("evt", clock) };
        events.push(ev);
        return { id: ev.id };
      },
      async call(c, input) {
        calls.push({ cap: c, input });
        // the Vault, unless a test brings its own: the people of a unit test may change the keys that test names; one who may only use a key is test/member-key-aim.live.test.ts (a test about refusing a key passes its own vault.items.list)
        if (c === "vault.items.list" && !calleeMap[c]) {
          const kind = (input as { kind?: unknown } | null)?.kind;
          return {
            items:
              kind !== undefined && kind !== "api_key"
                ? []
                : [...named].map((h, i) => ({ id: `vit_named${i}`, handle: h, kind: "api_key", yourLevel: "edit" })),
          };
        }
        if (c === "connections.get" && !calleeMap[c]) {
          // the connections capability: a person's own connection is theirs alone, the Space's is every member's
          if (fixtureMayUse(who, { type: "connection", id: (input as { connectionId?: string }).connectionId ?? null }))
            return { connection: {} };
          throw Object.assign(new Error("There is no such connection."), { error: { code: "validation.not_found" } });
        }
        // a follower of a Personal automation is given view by name (the real decision is held in test/automations.private.live.test.ts)
        if ((c === "access.share" || c === "access.unshare" || c === "access.grants.list") && !calleeMap[c])
          return { grants: [] };
        const f = calleeMap[c] ?? fakeRuns[c];
        if (!f) throw new Error(`unexpected call to ${c}`);
        return f(input, who);
      },
      authorize: (action, resource) => ({ effect: authorize(who, action, resource) ? "allow" : "deny" }),
      readsChat: () => true, // this harness has no chats of its own: `closed` says it all
      nothingMissing: o.nothingMissing ?? (() => true),
      mayAll: (people, action, resource) =>
        people.every((id) => !o.closed?.(id, resource) && (resource.type !== "automation" || authorize({ id }, action, resource))),
      everyone: o.everyone ?? (() => ["usr_alice", "usr_bob", "usr_admin"]),
      ...(o.recordFieldGate ? { recordFieldGate: o.recordFieldGate } : {}),
    };
  }

  let keys = 0;
  async function call(cap: string, raw0: unknown, who: Caller): Promise<any> {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    nameHandles(raw0);
    const input =
      IDEM_KEYED.has(cap) && !(raw0 as { idempotencyKey?: unknown }).idempotencyKey
        ? { ...(raw0 as object), idempotencyKey: `key_${++keys}` }
        : raw0;
    const bad = validateInput(cap, 1, input);
    if (bad.length) throw new Error(`${cap} input is invalid: ${bad.join("; ")}`);
    const h = (handlers as Record<string, (ctx: AutoCtx, input: unknown) => Promise<unknown>>)[cap];
    if (!h) throw new Error(`no handler for ${cap}`);
    events = [];
    const result = await h(ctxFor(cap, who), input);
    const badOut = validateOutput(cap, 1, result);
    if (badOut.length) throw new Error(`${cap} output is invalid: ${badOut.join("; ")}`);
    all.push(...events);
    return result;
  }

  /** Run consumer code (consumeEvent) with a ctx that may emit every automation.* event. */
  async function consumer<T>(who: Caller, f: (ctx: AutoCtx) => Promise<T>): Promise<T> {
    events = [];
    const r = await f(ctxFor(null, who));
    all.push(...events);
    return r;
  }

  return {
    db: raw,
    call,
    ctxFor,
    consumer,
    runs,
    get events(): Ev[] {
      return events;
    },
    allEvents: all,
    calls,
    callee(cap: string, f: Callee): void {
      calleeMap[cap] = f;
    },
    setNow(n: number): void {
      clock = n;
    },
    advance(ms: number): void {
      clock += ms;
    },
    now: (): number => clock,
    policy(key: string, value: unknown): void {
      raw.run(
        "INSERT OR REPLACE INTO automations_policy (policy_key, policy_value) VALUES (?, ?)",
        key,
        JSON.stringify(value),
      );
    },
  };
}
export type Harness = ReturnType<typeof harness>;

export function codeOf(e: unknown): string | undefined {
  return (e as { error?: { code?: string } } | null)?.error?.code;
}
export function reasonOf(e: unknown): unknown {
  return ((e as { error?: { details?: { reason?: unknown } } } | null)?.error?.details ?? {}).reason;
}
