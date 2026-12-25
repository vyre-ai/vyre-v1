// An agent that works with no person behind it (a night job, an automation) can only make the calls open to any member. On those it still asks before it carries closed words: the question goes to the person the agent belongs to.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import { peekReads, peekShown } from "../src/seams/answer-reads.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, effects: "read" | "write"): CapabilityDef =>
  ({ v: 1, name, summary: "s", input: { type: "object", properties: {} }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "member", risk: "low", effects, emits: [], idempotency: "natural", surfaces: {}, examples: [] }) as unknown as CapabilityDef;

function door(owner: string | undefined, verdict: "ask" | "shut", actingFor?: string, real = false, chats: string[] = []): { close: () => void; read: (at: string) => void; look: (ownLook?: CtxSeed["ownLook"]) => Promise<unknown>; approve: (body?: string) => Promise<unknown>; write: (body?: string) => Promise<{ status: string }>; asked: Array<string | undefined>; parked: Array<string | undefined>; ran: string[] } {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "svc_nightly", kind: "svc", status: "active", name: "Nightly", owner: "usr_dana" });
  s.putPrincipal({ id: "agt_night", kind: "agent", status: "active", name: "Night" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_night", "svc_nightly"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const asked: Array<string | undefined> = [];
  const parked: Array<string | undefined> = [];
  const ran: string[] = [];
  // with `real`, the stand-in checks only what no yes covered, as the daemon does
  const reads: string[] = [];
  let closed = false;
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap("tasks.say", "write"), cap("tasks.look", "read")]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async () => (ran.push("say"), {}),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    log: { debug: () => {}, info: () => {}, warn: (...a: unknown[]) => console.log(a), error: (...a: unknown[]) => console.log(a) } as never,
    agentOwner: () => owner,
    membership: () => true,
    carriedReads: () => [...reads],
    shutToAsker: async (seed) => closed && seed.actingFor === "usr_dana",
    carriedWordsShut: async (seed, why) => (asked.push(seed.actingFor), chats.push(why.chat), real && reads.every((r) => why.seen?.includes(r)) ? "open" : verdict),
    gate: {
      required: async () => null,
      verify: () => true,
      park: async (a: { seed: CtxSeed }) => (parked.push(a.seed.actingFor), { taskId: "tsk_1" }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_night" }, ...(actingFor === undefined ? {} : { actingFor }), thread: "thr_1" };
  const invoke = createInvoke(deps);
  const run = (more: Partial<CtxSeed>, body = "words"): Promise<{ status: string }> => invoke("tasks.say" as never, { threadId: "thr_guest", body } as never, { ...seed, ...more });
  return { close: () => void (closed = true), look: (ownLook) => invoke("tasks.look" as never, {} as never, { ...seed, thread: ownLook ? `thr_${ownLook.cap}` : "thr_look", ownLook }), write: (body?: string) => run({}, body), approve: (body?: string) => run({ approval: "yes" }, body), read: (at) => reads.push(at), asked, parked, ran };
}

test("the question goes to the person the agent belongs to, and nothing is written meanwhile", async () => {
  const d = door("usr_dana", "ask");
  assert.equal((await d.write()).status, "held");
  assert.deepEqual([d.asked, d.parked, d.ran], [["usr_dana"], ["usr_dana"], []]);
});

test("refused when that person may not read the source", async () => {
  const d = door("usr_dana", "shut");
  await assert.rejects(d.write(), (e: unknown) => /not_open_to_everyone/.test(JSON.stringify(e)));
  assert.deepEqual([d.parked, d.ran], [[], []]);
});

test("refused when the agent belongs to nobody", async () => {
  const d = door(undefined, "ask");
  await assert.rejects(d.write(), (e: unknown) => /not_open_to_everyone/.test(JSON.stringify(e)));
  assert.deepEqual([d.parked, d.ran], [[], []]);
});

test("an automations service behind the agent is not a person: the question still goes to the agents owner", async () => {
  const d = door("usr_dana", "ask", "svc_nightly");
  assert.equal((await d.write()).status, "held");
  assert.deepEqual([d.asked, d.parked, d.ran], [["usr_dana"], ["usr_dana"], []]);
});

test("a yes covers what had been read when it was asked, and a later closed read asks again", async () => {
  const d = door("usr_dana", "ask", undefined, true);
  d.read("channel:one");
  assert.equal((await d.write()).status, "held");
  await d.approve();
  assert.equal((await d.write()).status, "ok");
  d.read("channel:two");
  assert.equal((await d.write()).status, "held");
});

test("naming a chat in an action that does not post there does not keep a guest's words at home", async () => {
  const chats: string[] = [];
  const d = door("usr_dana", "ask", undefined, false, chats);
  await d.write();
  assert.deepEqual(chats, [""]);
});

test("what an agent with nobody behind it reads is kept for its owner, so the check finds it", async () => {
  const d = door("usr_dana", "ask");
  await d.look();
  assert.deepEqual(peekReads("thr_look", "agt_night", "usr_dana").map((r) => r.id), ["spc_1"]);
});

test("with two questions open, a yes to the first does not let the second's source out", async () => {
  const d = door("usr_dana", "ask", undefined, true);
  d.read("channel:one");
  assert.equal((await d.write("first")).status, "held");
  d.read("channel:two");
  assert.equal((await d.write("second")).status, "held");
  await d.approve("first");
  assert.equal((await d.write("third")).status, "held");
});

test("the same words asked again after a second closed read: the first yes does not cover the second source", async () => {
  const d = door("usr_dana", "ask", undefined, true);
  d.read("channel:one");
  assert.equal((await d.write("first")).status, "held");
  d.read("channel:two");
  assert.equal((await d.write("first")).status, "held");
  await d.approve("first");
  assert.equal((await d.write("third")).status, "held");
});

test("the server's own look before a change is kept as a name only when the change gives nothing back", async () => {
  const d = door("usr_dana", "ask");
  const look = (cap: string): Promise<unknown> => d.look({ cap, input: {} });
  const space = [{ type: "space", id: "spc_1" }];
  await look("files.write");
  assert.deepEqual(peekReads("thr_files.write", "agt_night", "usr_dana"), [], "nothing was read");
  assert.deepEqual(peekShown("thr_files.write", "agt_night", "usr_dana"), space, "its name is kept");
  await look("records.update");
  assert.deepEqual(peekReads("thr_records.update", "agt_night", "usr_dana"), space, "that change hands the thing back");
});

test("what is closed to the person now is written nowhere, whatever the action and whatever yes was given before", async () => {
  const d = door("usr_dana", "ask", undefined, true);
  d.read("channel:one");
  assert.equal((await d.write()).status, "held");
  await d.approve();
  assert.equal((await d.write()).status, "ok", "covered by the yes");
  d.close();
  await assert.rejects(d.write(), (e: unknown) => /not_open_to_everyone/.test(JSON.stringify(e)));
  assert.deepEqual([d.parked, d.ran], [["usr_dana"], ["say", "say"]]);
  await d.look();
});
