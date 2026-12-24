// Test harness for huddles: a real in-memory SQLite behind the host's ctx.db guard (huddles_* tables only), the module's own migration applied as the daemon would, a recording ctx and a fake client
// for the two things the module asks of the rest of Vyre: who may read a thread (access.check, authorize) and which agents a thread has (threads.get). No microphone, no provider: the room is rows.
import fs from "node:fs";
import { ProjectionHost } from "../../../kernel/src/store/projection.ts";
import { registry } from "../../../generated/registry.ts";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import type { RawDb } from "../../../host/src/ctx/db.ts";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import { setHuddlesHost } from "../projections.ts";
import type { HuddlesCtx } from "../projections.ts";
import { toBase64 } from "../../../lib/speech.ts";

export const NOW = 1_760_000_000_000;
export const TRACE = "0123456789abcdef0123456789abcdef";
export const SPACE = "spc_huddletest";
export const DANA = "usr_dana";
export const MAYA = "usr_maya";
export const LEO = "usr_leo";
export const OTTO = "agt_otto";
export const SCOUT = "agt_scout";
export const THREAD = "thr_room1";

export interface Emitted {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
}
type Principal = HuddlesCtx["principal"];

function openRaw(): RawDb {
  const host = ProjectionHost.open({ path: ":memory:", space: SPACE, projections: [] });
  const raw: RawDb = {
    all: (sql, ...args) => host.tx.all(sql, ...args),
    run: (sql, ...args) => ({ changes: host.tx.run(sql, ...args).changes }),
  };
  // the migration as the daemon runs it: split on semicolons, comment lines dropped
  const dir = new URL("../migrations/", import.meta.url);
  const sql = fs
    .readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .map((n) => fs.readFileSync(new URL(n, dir), "utf8"))
    .join("\n");
  for (const stmt of sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s !== ""))
    raw.run(stmt);
  return raw;
}

export interface HarnessOptions {
  /** Who may read the thread, by principal id. Default: the three people and the two agents. */
  readers?: string[];
  /** The agents the thread has, as threads.get answers. Default: Otto leads, Scout listens quietly. */
  agents?: Array<{ agentId: string; quiet?: boolean }>;
  /** The Space's public address, as the host would say it (null: none). Default https://space.example.com. */
  publicBase?: string | null;
  /** Seconds of audio one spoken sentence is. Default 1. */
  secondsPerSentence?: number;
}

export function harness(o: HarnessOptions = {}) {
  const raw = openRaw();
  const clock = { t: NOW };
  const readers = new Set(o.readers ?? [DANA, MAYA, LEO, OTTO, SCOUT]);
  const agents = o.agents ?? [{ agentId: OTTO }, { agentId: SCOUT, quiet: true }];
  const emitted: Emitted[] = [];
  const calls: Array<{ cap: string; input: unknown; by: string }> = [];
  const warns: Array<{ m: string; a?: Record<string, unknown> | undefined }> = [];
  const dropped: string[] = [];
  const agentList: Array<{ id: string; name: string; voice?: string }> = [{ id: OTTO, name: "Otto" }, { id: SCOUT, name: "Scout" }];
  const frames: Array<{ to: string[]; frame: Record<string, unknown> }> = [];
  const sent: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const answers = { budget: null as { limit: number | null; used: number } | Error | null, ice: "ok" as "ok" | "none" | "throws", mail: null as Error | { status: string } | null, sms: null as Error | { status: string } | null, senders: true, speak: null as Error | null, repeat: false, spend: null as Error | null, hidden: {} as Record<string, string[]>, onSpeak: null as ((n: number) => void | Promise<void>) | null, messages: [] as Array<{ messageId: string; author: { kind: string; id: string }; body: string; createdAt: number }> };
  let sentences = 0;
  setHuddlesHost({
    publish(_c, to, frame) {
      frames.push({ to: [...to], frame });
      return to.length;
    },
    mayOpen: async (person) => readers.has(person),
    agents: async () => agentList,
    postAs: async (person, threadId, body, idempotencyKey) => void calls.push({ cap: "chat.post", input: { threadId, body, idempotencyKey }, by: person }),
    publicBase: async () => o.publicBase === undefined ? "https://space.example.com" : o.publicBase,
    dropGuest: (_c, key) => void dropped.push(key),
    ice: async (_c, i) => {
      if (answers.ice === "throws") throw new Error("relay failed");
      if (answers.ice === "none") return null;
      return { servers: [{ urls: ["turn:relay.example:3478?transport=udp"], username: `1:${i.huddleId}:${i.who}`, credential: "c" }], ttl: 28800 };
    },
  });
  const db = scopedDb("huddles", raw, TRACE);
  const make = (principal: Principal, thread?: string): HuddlesCtx => ({
    space: SPACE,
    ...(thread ? { thread } : {}),
    principal,
    trace: { traceId: TRACE },
    now: () => clock.t,
    db,
    emit(name, subject, payload) {
      emitted.push({ name, subject, payload: payload as Record<string, unknown> });
      return null;
    },
    async call(cap, input) {
      calls.push({ cap, input, by: principal.id });
      if (cap === "access.check") {
        const i = input as { principal: { id: string } };
        return { decision: { effect: readers.has(i.principal.id) ? "allow" : "deny" } };
      }
      if (cap === "threads.get") return { thread: { threadId: THREAD, agents } };
      if (cap === "talk.speak") {
        const i = input as { text: string; requestId: string };
        sentences++;
        await answers.onSpeak?.(sentences);
        if (answers.speak) throw answers.speak;
        // a repeat of a sentence under its key: what the log kept is that it was spoken, never the audio
        if (answers.repeat) return { requestId: i.requestId, spoken: true, characters: i.text.length };
        const pcm = new Uint8Array(Math.round((o.secondsPerSentence ?? 1) * 32_000));
        return { requestId: i.requestId, audio: toBase64(pcm), format: "pcm_16000", ms: Math.round((o.secondsPerSentence ?? 1) * 1000), characters: i.text.length };
      }
      if (cap === "agents.list") return { agents: agentList.filter((a) => !answers.hidden[principal.id]?.includes(a.id)).map((a) => ({ agentId: a.id, name: a.name, ...(a.voice ? { voice: a.voice } : {}) })) };
      if (cap === "members.list") return { people: [{ id: DANA, name: "Dana Wine" }, { id: MAYA, name: "Maya Chen" }] };
      if (cap === "chat.post") return { message: { messageId: `msg_${calls.length}` } };
      if (cap === "chat.messages.list") return { messages: answers.messages };
      if (cap === "comms.senders.list") {
        if (!answers.senders) return { senders: [] };
        return { senders: [{ id: (input as { channel: string }).channel === "email" ? "mbx_space" : "num_space", scope: "space", usable: true, provider: "resend" }] };
      }
      if (cap === "mail.send" || cap === "telephony.send_sms") {
        sent.push({ cap, input: input as Record<string, unknown> });
        const a = cap === "mail.send" ? answers.mail : answers.sms;
        if (a instanceof Error) throw a;
        return a ?? { status: "sent" };
      }
      if (cap === "access.principals.list") return { principals: [{ id: DANA, name: "Dana Wine" }, { id: MAYA, name: "Maya Chen" }] };
      if (cap === "engine.spend.limit" || cap === "engine.spend.used") {
        const b = answers.budget;
        if (b instanceof Error) throw b;
        if (b === null) return cap === "engine.spend.limit" ? { micros: null } : { micros: 0 };
        return { micros: cap === "engine.spend.limit" ? b.limit : b.used };
      }
      if (cap === "engine.spend.record_tool") {
        if (answers.spend) throw answers.spend;
        return { ok: true };
      }
      throw new Error(`${cap} is not available`);
    },
    // the Space's seal, as far as a test needs: reversible, scoped, and not the bytes themselves
    seal: {
      seal: (v: Uint8Array, scope: string) => ({ scope, bytes: Buffer.from(v).toString("hex").split("").reverse().join("") }),
      unseal: (s: unknown) => new Uint8Array(Buffer.from((s as { bytes: string }).bytes.split("").reverse().join(""), "hex")),
    },
    authorize: (_a, r) => ({ effect: r.type === "thread" && readers.has(principal.id) ? "allow" : "deny" }),
    log: { info() {}, warn: (m, a) => void warns.push({ m, a }) },
  });
  const h = {
    emitted,
    agentList,
    calls,
    frames,
    dropped,
    sent,
    warns,
    answers,
    clock,
    readers,
    raw,
    person: (id: string) => make({ kind: "person", id }),
    agent: (id: string, thread?: string) => make({ kind: "agent", id }, thread),
    /** A person calling from inside a chat (the chat a call is made from is on the call). */
    personIn: (id: string, thread: string) => make({ kind: "person", id }, thread),
    host: () => make({ kind: "service", id: "svc_host" }),
    as_: (p: Principal) => make(p),
    named: (name: string) => emitted.filter((e) => e.name === name),
    names: () => emitted.map((e) => e.name),
    clear: () => (emitted.length = 0),
    advance: (ms: number) => void (clock.t += ms),
    rows: (sql: string, ...args: unknown[]) => db.all(sql, ...args) as Record<string, unknown>[],
  };
  return h;
}
export type Harness = ReturnType<typeof harness>;

/** Errors of a value against the generated contract of a capability, or of an event payload. */
export function contractErrors(cap: string, side: "in" | "out", value: unknown): string[] {
  const def = registry.capabilities.filter((c) => c.name === cap).sort((a, b) => b.v - a.v)[0];
  if (!def) return [`${cap} is not in the registry`];
  return validate(side === "in" ? def.input : def.output, value, "", registry.$defs);
}
export function eventErrors(name: string, payload: unknown): string[] {
  const def = registry.events.find((e) => e.name === name);
  if (!def) return [`${name} is not in the registry`];
  return validate(def.payload, payload, "", registry.$defs);
}
export function conformErrors(h: Harness): string[] {
  return h.emitted.flatMap((e) => eventErrors(e.name, e.payload).map((m) => `${e.name}: ${m}`));
}
export function codeOf(err: unknown): string {
  const e = err as { error?: { code?: string; details?: { reason?: string } } };
  return `${e?.error?.code ?? "unknown"}${e?.error?.details?.reason ? `:${e.error.details.reason}` : ""}`;
}
export async function failure(f: () => unknown): Promise<string> {
  try {
    await f();
  } catch (e) {
    return codeOf(e);
  }
  return "none";
}
