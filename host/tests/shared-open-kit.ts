// A chat of one agent that other people read, on a real access check, for the tests of what an agent may open there.
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import { peekShown, takeLeftOut } from "../src/seams/answer-reads.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

export const cap = (name: string, resource: object): CapabilityDef =>
  ({ v: 1, name, summary: "s", input: { type: "object", properties: {} }, output: { type: "object" }, errors: [], resource, permission: null, level: "view", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [] }) as unknown as CapabilityDef;

let n = 0;
export function chat(shared = true, more: Partial<InvokeDeps> = {}) {
  const s = new AccessSnapshot();
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  for (const id of ["usr_dana", "usr_gus"]) s.putPrincipal({ id, kind: "person", status: "active", name: id });
  s.putPrincipal({ id: "agt_x", kind: "agent", status: "active", name: "X" });
  const give = (who: string, id: string): void => s.putGrant({ id: `g_${who}_${id}`, subject_kind: "actor", subject_id: who, resource_type: "file", resource_id: id, level: "view" });
  for (const id of ["fil_open", "fil_dana", "fil_shut", "fil_own"]) s.putResource({ id, type: "file", parent_id: null, label: 0, owner_id: null, holds: 0 });
  for (const who of ["usr_dana", "agt_x"]) for (const id of ["fil_open", "fil_dana", "fil_own"]) give(who, id);
  give("usr_gus", "fil_open");
  for (const [id, type] of [["chn_dana", "channel"], ["tsk_dana", "task"]] as const) {
    s.putResource({ id, type, parent_id: null, label: 0, owner_id: null, holds: 0 });
    for (const who of ["usr_dana", "agt_x"]) s.putGrant({ id: `g_${who}_${id}`, subject_kind: "actor", subject_id: who, resource_type: type, resource_id: id, level: "view" });
  }
  for (const [id, who] of [["eml_dana", ["usr_dana", "agt_x"]], ["eml_open", ["usr_dana", "agt_x", "usr_gus"]]] as const) {
    s.putResource({ id, type: "mail_message", parent_id: null, label: 0, owner_id: null, holds: 0 });
    for (const w of who) s.putGrant({ id: `g_${w}_${id}`, subject_kind: "actor", subject_id: w, resource_type: "mail_message", resource_id: id, level: "view" });
  }
  // a task its person may not open, though the agent may
  s.putResource({ id: "tsk_shut", type: "task", parent_id: null, label: 0, owner_id: null, holds: 0 });
  s.putGrant({ id: "g_x_shut", subject_kind: "actor", subject_id: "agt_x", resource_type: "task", resource_id: "tsk_shut", level: "view" });
  for (const who of ["usr_dana", "agt_x"]) s.putGrant({ id: `g_${who}`, subject_kind: "actor", subject_id: who, resource_type: "space", resource_id: "spc_1", level: "view" });
  const ran: string[] = [];
  const thread = `thr_shared${++n}`;
  const deps: InvokeDeps = {
    caps: indexCapabilities([
      cap("files.read", { type: "file", id: "/fileId" }),
      cap("tasks.get", { type: "task", id: "/taskId" }),
      cap("tasks.history", { type: "task", id: "/taskId" }),
      cap("goals.get", { type: "space" }),
      cap("events.list", { type: "space" }),
      ...["inbox.thread", "inbox.threads", "inbox.list_by_contact", "inbox.unmatched", "inbox.needs_match", "inbox.thread_conversation", "inbox.match_suggestions"].map((name) => cap(name, { type: "space" })),
      cap("mail.thread.get", { type: "space" }),
      cap("mail.delivery_state", { type: "space" }),
      cap("inbox.list_by_thread", { type: "space" }),
      cap("email_builder.get", { type: "space" }),
      cap("forum.feed", { type: "space" }),
      cap("tasks.by_key", { type: "space" }),
      cap("notes.list", { type: "space" }),
      cap("records.query", { type: "space" }),
      cap("records.search", { type: "space" }),
      cap("records.counts", { type: "space" }),
      cap("chat.transcript.search", { type: "space" }),
      { ...cap("goals.progress", { type: "space" }), effects: "write" } as CapabilityDef,
      { ...cap("files.rename", { type: "file", id: "/fileId" }), effects: "write" } as CapabilityDef,
      ...["tasks.submit", "tasks.working_notes.set", "tasks.rename"].map((name) => ({ ...cap(name, { type: "task", id: "/taskId" }), effects: "write" }) as CapabilityDef),
      { ...cap("channels.join", { type: "channel", id: "/channelId" }), effects: "write" } as CapabilityDef,
    ]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async (_ctx: unknown, input: unknown) => (ran.push((input as { fileId: string }).fileId), JSON.parse((input as { gives?: string }).gives ?? `{"text":"310k"}`)),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    log: { debug() {}, info() {}, warn() {}, error() {} } as never,
    typeOf: (id: string) => s.resource(id)?.type,
    readByOthers: async () => shared,
    closedThere: async (_asker, _thread, things) => things.filter((r) => authorize(s, { principal: "usr_gus", action: { perm: null, level: "view" }, resource: r, now: 1_000 } as never).effect !== "allow"),
    keptUnder: (id) => (id === "fil_own" ? "agt_x" : undefined),
    ...more,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_x" }, actingFor: "usr_dana", thread };
  const invoke = createInvoke(deps);
  const call = (name: string, input: object): Promise<unknown> => invoke(name as never, input as never, seed);
  const open = (fileId: string, seedMore: Partial<CtxSeed> = {}): Promise<unknown> => invoke("files.read" as never, { fileId } as never, { ...seed, ...seedMore });
  const refusal = async (fileId: string): Promise<string> => {
    const e = (await open(fileId).then(() => assert.fail(`${fileId} was opened`), (x: unknown) => x)) as { error?: Record<string, unknown> };
    const { traceId: _t, ...said } = e.error ?? {};
    assert.ok(e.error, String(e));
    return JSON.stringify(said);
  };
  return { open, call, refusal, ran, told: () => takeLeftOut(thread, "agt_x", "usr_dana"), read: () => peekShown(thread, "agt_x", "usr_dana").map((r) => r.id) };
}
