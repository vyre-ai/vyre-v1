// A real SQLite database (node:sqlite, in memory) behind the host's module table guard, and a ctx that checks what the invoke pipeline checks: inputs, outputs and event payloads against the
// generated validators, and that a capability emits only the events it declares. Projects, threads and the running turn are scripted so that who may read can be driven.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBlobStore } from "../../../host/src/ctx/blobs.ts";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { registry } from "../../../generated/registry.ts";
import { validateEvent, validateInput, validateOutput } from "../../../generated/validators.ts";
import { handlers, hostCalls } from "../impl.ts";
import type { Db, ForumCtx } from "../projections.ts";

// Boundary B2 keeps node:sqlite out of module import lines; the fixture asks the runtime for the built-in.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const migrations = new URL("../migrations/", import.meta.url);
const schema = readdirSync(migrations)
  .sort()
  .map((f) => readFileSync(new URL(f, migrations), "utf8"));
export const TRACE = "0123456789abcdef0123456789abcdef";
export const NOW = 1_762_160_000_000;
export const ME = "usr_ilian",
  ALINA = "usr_alina";
/** An app a person connected from outside, such as Claude Code. */
export const OUTSIDE = "agt_outside";

export interface Ev {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
  opts?: Record<string, unknown> | undefined;
}
export interface Who {
  id: string;
  kind?: "person" | "agent";
  actingFor?: string;
  thread?: string;
  origin?: string;
  forAgent?: string;
  /** where what an app from outside has read is kept */
  readIn?: string;
}
export interface ThreadDef {
  projectId?: string;
  reach?: "project" | "people";
  scopeType?: "task";
  scopeId?: string;
  /** The people in the chat. */
  people?: string[];
}

/** A task made of a post: what was asked for and by whom. A test sets its state, or who may not open it. */
export interface Made { taskId: string; by: string; input: Record<string, unknown>; state?: string; shut?: string[] }

export function harness(o: { projects?: Record<string, string[]>; threads?: Record<string, ThreadDef>; guests?: string[]; /** Who is in the company; not known without it. */ members?: string[]; tasks?: Record<string, string>; done?: string[]; unchecked?: string[]; selfChecked?: string[]; histories?: Record<string, [string, string][]>; checkers?: Record<string, string>; skills?: Record<string, { tier: string; files?: number; own?: boolean }>; /** What agents themselves may open, whoever they act for. */ agentProjects?: string[]; /** Lines remembered about the person alone. */ facts?: string[]; /** What the person typed in private, oldest first: a plain line is from the chat that posts. */ typed?: (string | { threadId: string; text: string })[]; /** Who may give an agent work. Not listed: nobody. */ usable?: Record<string, string[]> } = {}) {
  const saved: { by: string; text: string; source: string; keep?: boolean }[] = [];
  let turnModel = "test-model-1";
  const sqlite = new DatabaseSync(":memory:");
  for (const sql of schema) sqlite.exec(sql);
  const blobs = createBlobStore({ dir: mkdtempSync(join(tmpdir(), "forum-blobs-")), key: "forum-test-key-0123456789" }).forModule("forum");
  const norm = (a: unknown): unknown => (a === undefined ? null : a);
  const raw: Db = {
    all: (sql, ...args) => sqlite.prepare(sql).all(...(args.map(norm) as never[])),
    run: (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...(args.map(norm) as never[])).changes) }),
  };
  const projects = structuredClone(o.projects ?? {});
  const threads = o.threads ?? {};
  let clock = NOW;
  let events: Ev[] = [];
  const made: Made[] = [];
  const emitsOf = (cap: string): Set<string> => new Set(registry.capabilities.find((c) => c.name === cap)?.emits ?? []);
  const personFor = (who: Who) => (who.kind === "agent" ? who.actingFor : who.id);

  function ctxFor(cap: string, who: Who): ForumCtx {
    const allowed = emitsOf(cap);
    return {
      space: "spc_test",
      principal: { kind: who.kind ?? "person", id: who.id },
      ...(who.actingFor ? { actingFor: who.actingFor } : {}),
      ...(who.thread ? { thread: who.thread } : {}),
      ...(who.origin ? { origin: who.origin } : {}),
      ...(who.forAgent ? { forAgent: who.forAgent } : {}),
      ...(who.readIn ? { readIn: who.readIn } : {}),
      trace: { traceId: TRACE },
      now: () => clock,
      db: scopedDb("forum", raw, TRACE),
      blobs,
      authorize: (_action, r) => {
        const person = personFor(who) ?? "";
        const yes = r.type === "space" ? !o.guests?.includes(person) : who.kind === "agent" && o.agentProjects ? o.agentProjects.includes(r.id ?? "") : projects[r.id ?? ""]?.includes(person);
        return { effect: yes ? "allow" : "deny" };
      },
      ...(o.members ? { members: () => o.members! } : {}),
      mayAll: (people, _action, r) =>
        people.every((p) => (r.type === "space" ? !o.guests?.includes(p) : projects[r.id ?? ""]?.includes(p) === true)),
      agentMay: (_agent, person, _action, r) => (!o.agentProjects || o.agentProjects.includes(r.id ?? "")) && projects[r.id ?? ""]?.includes(person) === true,
      emit(name, subject, payload, opts) {
        if (!allowed.has(name)) throw new Error(`${cap} emitted ${name}, which it does not declare`);
        const bad = validateEvent(name, payload);
        if (bad.length) throw new Error(`${name} payload is invalid: ${bad.join("; ")}`);
        events.push({ name, subject, payload: payload as Record<string, unknown>, opts: opts as Record<string, unknown> });
        return {};
      },
      async call(c, input) {
        if (c === "threads.get") {
          const id = (input as { threadId: string }).threadId;
          const t = threads[id];
          if (!t) throw new Error("no such thread");
          const { people = [], ...rest } = t;
          return { thread: { threadId: id, ...rest, members: people.map((p) => ({ kind: "person", id: p })) } };
        }
        // what Vyre remembers about the person alone, and what they typed in a chat
        if (c === "memory.facts.list") return { facts: (o.facts ?? []).map((text) => ({ text })) };
        // as chat answers it: without the newest line of the chat that is named, or the newest of all
        if (c === "chat.messages.private_typed") {
          const all = (o.typed ?? []).map((l) => (typeof l === "string" ? { threadId: who.thread ?? "thr_1", text: l } : l));
          const here = all.map((l) => l.threadId).lastIndexOf((input as { threadId?: string }).threadId ?? "");
          return { lines: all.filter((_, i) => i !== (here === -1 ? all.length - 1 : here)) };
        }
        // a task sits on a record; a project's record is named after it here
        if (c === "tasks.create") {
          const i = input as Record<string, unknown>;
          if (typeof i["idempotencyKey"] !== "string") throw new Error("tasks.create needs an idempotencyKey");
          const taskId = `tsk_made${made.length + 1}`;
          made.push({ taskId, by: who.id, input: i });
          return { task: { id: taskId } };
        }
        if (c === "tasks.get") {
          const id = (input as { taskId: string }).taskId;
          const job = made.find((m) => m.taskId === id);
          if (job) {
            if (job.shut?.includes(who.id)) throw new Error("not yours");
            return { task: { id, state: job.state ?? "todo", ...job.input } };
          }
          return { task: { recordId: o.tasks?.[id], state: o.done?.includes(id) ? "done" : "doing", assigned: { kind: "agent", id: "agt_doer" }, ...(o.checkers?.[id] ? { approver: { kind: "agent", id: o.checkers[id] } } : {}) } };
        }
        // a finished task was approved by the person, unless a test says nobody checked it, or only the one who did it
        if (c === "tasks.history") {
          const id = (input as { taskId: string }).taskId;
          const by = o.selfChecked?.includes(id) ? "agt_doer" : ME;
          // oldest first as written in a test, answered newest first
          const told = o.histories?.[id];
          if (told) return { entries: [...told].reverse().map(([type, who2]) => ({ type, by: who2 })) };
          return { entries: o.unchecked?.includes(id) ? [] : [{ type: "approved", by }] };
        }
        if (c === "skills.load") {
          const name = (input as { name: string }).name;
          // the skills of the world are rook's: another agent does not have them
          const s = who.id === "agt_rook" ? o.skills?.[name] : undefined;
          if (!s) throw new Error("no such skill");
          return { skill: { name, description: "Does it", tier: s.tier, ...(s.own ? { own: true } : {}), text: `---\nname: ${name}\n---\nSteps`, files: new Array(s.files ?? 0).fill({}) } };
        }
        if (c === "skills.save") {
          const { text, source, keep } = input as { text: string; source: string; keep?: boolean };
          saved.push({ by: who.id, text, source, ...(keep === undefined ? {} : { keep }) });
          return { skill: { name: "taken", rev: 1 } };
        }
        if (c === "projects.get") return { project: { title: `Title of ${(input as { projectId: string }).projectId}`, recordId: `rec_${(input as { projectId: string }).projectId}` } };
        if (c === "projects.list") return { projects: Object.keys(projects).map((p) => ({ projectId: p, recordId: `rec_${p}` })) };
        if (c === "agents.get") return { agent: { runtime: (input as { agentId: string }).agentId === OUTSIDE ? "outside" : "vyre" } };
        if (c === "agents.outside.usable") return { usable: o.usable?.[(input as { agentId: string }).agentId]?.includes(personFor(who) ?? "") === true };
        if (c === "engine.turns.list")
          return { turns: [{ agentId: who.id, model: turnModel, engine: "claude", state: "running" }] };
        throw new Error(`unexpected call to ${c}`);
      },
      log: { warn: () => {} },
    };
  }

  let keys = 0;
  /** Call a capability the way the pipeline does: validate the input, run the handler, validate the output. */
  async function call(cap: string, raw0: Record<string, unknown>, who: Who | string = ME): Promise<any> { // standard-ok: a test reads answers loosely
    const w: Who = typeof who === "string" ? { id: who } : who;
    const needsKey = (
      registry.capabilities.find((c) => c.name === cap)?.input as { required?: string[] } | undefined
    )?.required?.includes("idempotencyKey");
    const input =
      needsKey && raw0["idempotencyKey"] === undefined ? { ...raw0, idempotencyKey: `key_${++keys}` } : raw0;
    const bad = validateInput(cap, 1, input);
    if (bad.length) throw new Error(`${cap} input is invalid: ${bad.join("; ")}`);
    const h = (handlers as Record<string, (ctx: ForumCtx, input: unknown) => Promise<unknown>>)[cap];
    if (!h) throw new Error(`no handler for ${cap}`);
    events = [];
    const result = await h(ctxFor(cap, w), input);
    const badOut = validateOutput(cap, 1, result);
    if (badOut.length) throw new Error(`${cap} output is invalid: ${badOut.join("; ")}`);
    return result;
  }

  /** Whom a saved post tells, asked as the server does. */
  const told = (postId: string) => hostCalls["forum.told"](ctxFor("forum.post", { id: "host", kind: "service" as never }), { postId });

  return {
    call,
    /** what the host hands a module when it asks one of its own questions */
    ctx: (cap: string, person: string): ForumCtx => ctxFor(cap, { id: person }),
    told,
    saved,
    /** the model the agent's running turn is on */
    model(m: string): void {
      turnModel = m;
    },
    db: raw,
    made,
    get events(): Ev[] {
      return events;
    },
    advance(ms: number): void {
      clock += ms;
    },
    leave(projectId: string, person: string): void {
      projects[projectId] = (projects[projectId] ?? []).filter((p) => p !== person);
    },
    /** an agent of `person`, asking in `thread` */
    agent: (person: string, thread?: string): Who => ({
      id: "agt_rook",
      kind: "agent",
      actingFor: person,
      ...(thread ? { thread } : {}),
    }),
  };
}

export function codeOf(e: unknown): string | undefined {
  return (e as { error?: { code?: string } } | null)?.error?.code;
}
export const failed = (p: Promise<unknown>): Promise<string | undefined> =>
  p.then(
    () => undefined,
    (e: unknown) => codeOf(e) ?? String(e),
  );
