// A real SQLite database (node:sqlite, in memory) behind the same table guard the host uses for ctx.db, plus a ctx that checks what the invoke pipeline checks:
// inputs, outputs and event payloads against the generated validators, and that a capability emits only events it declares.
import { readFileSync } from "node:fs";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { mintUuid } from "../../../lib/ids.ts";
import { registry } from "../../../generated/registry.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers } from "../impl.ts";
import type { Db, TasksCtx } from "../projections.ts";
import { NOW } from "./seed.ts";
import type { Caller } from "./seed.ts";

// Boundary B2 keeps the node:sqlite module out of the import lines of modules: only the host builds a ctx and opens databases. A test still needs a real SQL engine behind the host's table guard,
// so the fixture asks the runtime for the built-in. Swap this for the testkit's in-memory database when it exports one.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const schema = readFileSync(new URL("../../../generated/modules/tasks/schema.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/0001_tasks_state.sql", import.meta.url), "utf8");
const tickets = readFileSync(new URL("../migrations/0002_ticket_fields.sql", import.meta.url), "utf8");
const clockSql = readFileSync(new URL("../migrations/0003_clock.sql", import.meta.url), "utf8");
const createdForSql = readFileSync(new URL("../migrations/0004_created_for.sql", import.meta.url), "utf8");
const archiveSql = readFileSync(new URL("../migrations/0005_archive.sql", import.meta.url), "utf8");
const momentSql = readFileSync(new URL("../migrations/0006_moment.sql", import.meta.url), "utf8");
const askSql = readFileSync(new URL("../migrations/0007_ask.sql", import.meta.url), "utf8");
const proofSql = readFileSync(new URL("../migrations/0008_proof.sql", import.meta.url), "utf8");
const seenSql = readFileSync(new URL("../migrations/0009_ask_seen.sql", import.meta.url), "utf8");
const lookSql = readFileSync(new URL("../migrations/0010_look.sql", import.meta.url), "utf8");
const cursorSql = readFileSync(new URL("../migrations/0011_cursor_putback.sql", import.meta.url), "utf8");
const proofSql2 = readFileSync(new URL("../migrations/0012_look_proof.sql", import.meta.url), "utf8");
const workersSql = readFileSync(new URL("../migrations/0013_workers.sql", import.meta.url), "utf8");
const readSql = readFileSync(new URL("../migrations/0014_read.sql", import.meta.url), "utf8");
const unseenSql = readFileSync(new URL("../migrations/0015_read_unseen.sql", import.meta.url), "utf8");
const quietSql = readFileSync(new URL("../migrations/0016_quiet.sql", import.meta.url), "utf8");
export const TRACE = "0123456789abcdef0123456789abcdef";

export interface Ev {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
  opts?: Record<string, unknown> | undefined;
  id: string;
}
export interface CallLog {
  cap: string;
  input: unknown;
}
type Authorize = (
  who: { id: string },
  action: { perm: string | null; level: string },
  resource: { type: string; id: string | null },
) => boolean;
type Callee = (input: any, who: { id: string }) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The calls that only keep a task's thread (the work baton): they are logged apart in `threadCalls`, so a test about a release or a resume counts only the calls it is about. */
const THREAD_CAPS: ReadonlySet<string> = new Set([
  "chat.start",
  "chat.post",
  "threads.get",
  "threads.members.add",
  "threads.add_agent",
  "threads.members.remove",
  "threads.remove_agent",
]);

export interface HarnessOptions {
  now?: number;
  /** the kernel's answer for group and role access; the default denies. A task it says no to is one the door does not know, unless it is closed */
  authorize?: Authorize;
  /** a task the door knows and closes to this person, as one in a closed project is */
  closed?: (who: string, resource: { type: string; id: string | null }) => boolean;
  /** does everybody see all of a record that the agent knows of it (TasksCtx.nothingMissing)? The default says yes */
  nothingMissing?: NonNullable<TasksCtx["nothingMissing"]>;
  /** let into the task by name */
  namedOn?: (taskId: string, id: string) => boolean;
  /** every active person of the company; left out, nobody can say */
  everyone?: () => readonly string[];
  /** was this chat always this person\u0027s alone */
  aloneIn?: (person: string, threadId: string) => boolean;
  /** capabilities a handler may call, by name */
  calls?: Record<string, Callee>;
}

const norm = (a: unknown): unknown => (a === undefined ? null : a);

/** The person who approved the held call this one resumes, when a test says so. */
const approvedOf = (who: object): string | undefined => (who as { approvedBy?: string }).approvedBy;

export function harness(o: HarnessOptions = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schema);
  sqlite.exec(migration);
  sqlite.exec(tickets);
  sqlite.exec(clockSql);
  sqlite.exec(createdForSql);
  sqlite.exec(archiveSql);
  sqlite.exec(momentSql);
  sqlite.exec(askSql);
  sqlite.exec(proofSql);
  sqlite.exec(seenSql);
  sqlite.exec(lookSql);
  sqlite.exec(cursorSql);
  sqlite.exec(proofSql2);
  sqlite.exec(workersSql);
  sqlite.exec(readSql);
  sqlite.exec(unseenSql);
  sqlite.exec(quietSql);
  const raw: Db = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
  };
  let clock = o.now ?? NOW;
  let events: Ev[] = [];
  const all: Ev[] = [];
  const calls: CallLog[] = [];
  const threadCalls: CallLog[] = [];
  const calleeMap: Record<string, Callee> = { ...(o.calls ?? {}) };
  const authorize: Authorize = o.authorize ?? (() => false);
  const emitsOf = (cap: string): Set<string> => new Set(registry.capabilities.find((c) => c.name === cap)?.emits ?? []);

  function ctxFor(cap: string, who: Caller): TasksCtx {
    const allowed = emitsOf(cap);
    return {
      space: "spc_test",
      principal: { kind: who.kind ?? "person", id: who.id },
      ...(who.actingFor ? { actingFor: who.actingFor } : {}),
      ...(approvedOf(who) !== undefined ? { approvedBy: approvedOf(who)! } : {}),
      ...((who as { yesToWords?: string }).yesToWords !== undefined ? { yesToWords: (who as { yesToWords?: string }).yesToWords! } : {}),
      ...((who as { wordsBy?: string }).wordsBy !== undefined ? { wordsBy: (who as { wordsBy?: string }).wordsBy! } : {}),
      // the capability that made a nested call (the pipeline sets it): a Run's step, a gate capability
      ...((who as { callerCap?: string }).callerCap ? { callerCap: (who as { callerCap?: string }).callerCap } : {}),
      ...((who as { callerModule?: string }).callerModule ? { callerModule: (who as { callerModule?: string }).callerModule } : {}),
      ...((who as { forwarded?: boolean }).forwarded ? { forwarded: true } : {}),
      origin: (who as { origin?: string }).origin ?? "user", // a call as from the app, as the gateway makes it
      trace: { traceId: TRACE },
      ...(who.device ? { device: who.device } : {}),
      ...(who.thread ? { thread: who.thread } : {}),
      ...(who.readIn ? { readIn: who.readIn } : {}),
      ...((who as { stepRead?: TasksCtx["stepRead"] }).stepRead ? { stepRead: (who as { stepRead?: TasksCtx["stepRead"] }).stepRead! } : {}),
      ...((who as { turn?: { kind: string } }).turn ? { turn: (who as { turn: { kind: string } }).turn } : {}),
      now: () => clock,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      db: scopedDb("tasks", raw, TRACE),
      emit(name, subject, payload, opts) {
        if (!allowed.has(name)) throw new Error(`${cap} emitted ${name}, which it does not declare`);
        const bad = validateEvent(name, payload);
        if (bad.length) throw new Error(`${name} payload is invalid: ${bad.join("; ")}`);
        const ev: Ev = {
          name,
          subject,
          payload: payload as Record<string, unknown>,
          opts: opts as Record<string, unknown> | undefined,
          id: `evt_${mintUuid(clock).replaceAll("-", "")}`,
        };
        events.push(ev);
        return { id: ev.id };
      },
      async call(c, input) {
        if (c === "spaces.get" && !calleeMap[c]) return { space: { name: "Northwind" } }; // the Space's name gives its task keys their letters, once
        if ((c === "host.hook.call.engine.set_word" || c === "host.hook.call.engine.touch_word") && !calleeMap[c]) return {}; // whose word the task is: the engine keeps it
        (THREAD_CAPS.has(c) ? threadCalls : calls).push({ cap: c, input });
        const f = calleeMap[c];
        if (c === "agents.get" && !f) return { agent: { agentId: (input as { agentId: string }).agentId } }; // made by a person
        if (!f) throw new Error(`unexpected call to ${c}`);
        return f(input, who);
      },
      authorize: (action, resource) => {
        // an agent that acts for somebody is asked about as the two together, as the real door does
        const shut = [who.id, who.actingFor].some((id) => id !== undefined && o.closed?.(id, resource) === true);
        const yes = !shut && authorize(who, action, resource);
        return { effect: yes ? "allow" : "deny", reason: yes ? "grant" : shut ? "no_grant" : "not_found" };
      },
      // this harness has no roles of its own: whoever it lets use a task is in the task's group or role
      inSeat: (seat, id) => authorize({ id }, { perm: null, level: "use" }, { type: "task", id: seat.id }),
      ...(o.namedOn ? { namedOn: o.namedOn } : {}),
      ...(o.everyone ? { everyone: o.everyone } : {}),
      ...(o.aloneIn ? { aloneIn: o.aloneIn } : {}),
      readsChat: () => true, // this harness has no chats of its own: `closed` says it all
      nothingMissing: o.nothingMissing ?? (() => true),
      mayAll: (people, _action, resource) => !people.some((id) => o.closed?.(id, resource) === true),
      seal: {
        seal: (v, scope) => ({
          keyId: "k1",
          nonce: "n1",
          bytes: Buffer.from(`${scope}\n`).toString("base64") + "." + Buffer.from(v).toString("base64"),
        }),
        unseal: (s) => {
          const [scope, body] = s.bytes.split(".");
          if (!scope || !body || Buffer.from(scope, "base64").toString() !== "tasks.approval\n")
            throw new Error("bad seal");
          return new Uint8Array(Buffer.from(body, "base64"));
        },
      },
    };
  }

  /** Call a capability the way the pipeline does: validate the input, run the handler, validate the output. Events of a failed call are dropped. */
  let keys = 0;
  async function call(cap: string, raw0: unknown, who: Caller): Promise<any> {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    // tasks.create requires an idempotency key; the tests do not care which
    const input =
      cap === "tasks.create" && !(raw0 as { idempotencyKey?: unknown }).idempotencyKey
        ? { ...(raw0 as object), idempotencyKey: `key_${++keys}` }
        : raw0;
    const bad = validateInput(cap, 1, input);
    if (bad.length) throw new Error(`${cap} input is invalid: ${bad.join("; ")}`);
    const h = (handlers as Record<string, (ctx: TasksCtx, input: unknown) => Promise<unknown>>)[cap];
    if (!h) throw new Error(`no handler for ${cap}`);
    events = [];
    const result = await h(ctxFor(cap, who), input);
    const badOut = validateOutput(cap, 1, result);
    if (badOut.length) throw new Error(`${cap} output is invalid: ${badOut.join("; ")}`);
    all.push(...events);
    return result;
  }

  return {
    sqlite,
    db: raw,
    call,
    ctxFor,
    get events(): Ev[] {
      return events;
    },
    allEvents: all,
    calls,
    threadCalls,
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
        "INSERT OR REPLACE INTO tasks_policy (policy_key, policy_value) VALUES (?, ?)",
        key,
        JSON.stringify(value),
      );
    },
  };
}
export type Harness = ReturnType<typeof harness>;

/** The error code of a thrown HostError. */
export function codeOf(e: unknown): string | undefined {
  return (e as { error?: { code?: string } } | null)?.error?.code;
}
export function reasonOf(e: unknown): unknown {
  return ((e as { error?: { details?: { reason?: unknown } } } | null)?.error?.details ?? {}).reason;
}
