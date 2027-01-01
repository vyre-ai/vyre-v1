// An agent from outside is refused for words that are not open to everyone. Its person is asked only when the call it made itself was refused: a call inside another may come after something was already saved, and a yes would save that again.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { closedDetails, notOpen } from "../../lib/closed-words.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import { fail } from "../src/routes/errors.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({
    v: 1,
    name,
    summary: "s",
    input: { type: "object" },
    output: { type: "object" },
    errors: [],
    resource: { type: "space" },
    permission: null,
    level: "view",
    risk: "low",
    effects: "write",
    emits: [],
    idempotency: "natural",
    surfaces: {},
    examples: [],
  }) as unknown as CapabilityDef;

function door(inChat = false, taskOffer = true): { call: (name: string, mayAsk?: boolean) => Promise<{ status: string }>; saved: string[]; asked: string[] } {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_code", kind: "agent", status: "active", name: "Code" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_code"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const saved: string[] = [];
  const asked: string[] = [];
  const deps: InvokeDeps = {
    caps: indexCapabilities(["tasks.first", "tasks.words", "tasks.two", "tasks.create"].map(cap)),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name: string) => async (ctx, input) => {
      if (name === "tasks.words" || name === "tasks.create") throw fail("validation.precondition_failed", "0".repeat(32), { message: notOpen("here"), details: { ...closedDetails((input as { mayAsk: boolean }).mayAsk), ...(name === "tasks.create" && taskOffer ? { taskOffer: true } : {}) } });
      if (name === "tasks.first") saved.push("first");
      else {
        await ctx.call("tasks.first" as never, {});
        await ctx.call("tasks.words" as never, input);
      }
      return {};
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    gate: {
      required: async () => null,
      verify: () => false,
      park: async (a: { cap: CapabilityDef }) => (asked.push(a.cap.name), { taskId: "tsk_1" }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_code" }, actingFor: "usr_dana", ...(inChat ? { thread: "thr_1" } : { readIn: "outside:usr_dana" }), askPerson: "if_refused" };
  return { call: (name, mayAsk = true) => createInvoke(deps)(name as never, { mayAsk }, seed), saved, asked };
}
const refused = (e: unknown): boolean => /not_open_to_everyone/.test(JSON.stringify(e));

test("the call it made itself waits for its person", async () => {
  const d = door();
  assert.equal((await d.call("tasks.words")).status, "held");
  assert.deepEqual(d.asked, ["tasks.words"]);
});

test("words that are not its person's to give are refused, and nobody is asked", async () => {
  const d = door();
  await assert.rejects(d.call("tasks.words", false), refused);
  assert.deepEqual(d.asked, []);
});

test("a call that saved something before it was refused inside is not asked about: a yes would save that twice", async () => {
  const d = door();
  await assert.rejects(d.call("tasks.two"), refused);
  assert.deepEqual([d.saved, d.asked], [["first"], []]);
});

test("an agent in a chat asks its person about a new task, and about nothing else", async () => {
  const d = door(true);
  assert.equal((await d.call("tasks.create")).status, "held");
  await assert.rejects(d.call("tasks.words"), refused);
  assert.deepEqual(d.asked, ["tasks.create"]);
});

test("an agent in a chat is not asked about a new task refused for any other words", async () => {
  const d = door(true, false);
  await assert.rejects(d.call("tasks.create"), refused);
  assert.deepEqual(d.asked, []);
});

// Allow runs the held call again. It counts as a yes to the words only when the card that was pressed warned about them.
async function allowed(warned: boolean, name = "tasks.create"): Promise<(string | undefined)[]> {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  s.putGrant({ id: "gnt_dana", subject_kind: "actor", subject_id: "usr_dana", resource_type: "space", resource_id: "spc_1", level: "manage" });
  const seen: (string | undefined)[] = [];
  const invoke = createInvoke({
    caps: indexCapabilities(["gate.release", name].map(cap)),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (n: string) => async (ctx) => {
      if (n === "gate.release") await ctx.call(name as never, {}, { approvalToken: "apv", onBehalfOf: "usr_dana" });
      else seen.push(ctx.yesToWords, ctx.wordsBy);
      return {};
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    gate: {
      required: async () => null,
      verify: () => true,
      resume: async () => ({ principal: { kind: "person", id: "usr_dana" }, thread: "thr_1", askedBy: "agt_code", ...(warned ? { closedWords: true } : {}) }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  });
  await invoke("gate.release" as never, {}, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } });
  return seen;
}

test("Allow on a card that warned is a yes to the words, and says which agent wrote a new task's", async () => {
  assert.deepEqual(await allowed(true), ["usr_dana", "agt_code"]);
  // a yes to move or change a task keeps the agent too, so those words stay on record as the agent's
  assert.deepEqual(await allowed(true, "tasks.first"), ["usr_dana", "agt_code"]);
  // anything that is not a task keeps no agent name
  assert.deepEqual(await allowed(true, "notes.first"), ["usr_dana", undefined]);
});

test("Allow on a card that did not warn is no yes to the words", async () => {
  assert.deepEqual(await allowed(false), [undefined, undefined]);
});

test("a kept yes is asked again once somebody new is in the chat", async () => {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_code", kind: "agent", status: "active", name: "Code" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_code"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  let people = "usr_dana";
  const agent: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_code" }, actingFor: "usr_dana", thread: "thr_1" };
  const input = { threadId: "thr_1", body: "the figures" };
  const post = { ...cap("chat.post"), input: { type: "object", properties: { threadId: { type: "string" }, body: { type: "string" } } } } as CapabilityDef;
  const invoke = createInvoke({
    caps: indexCapabilities([cap("gate.release"), post]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (n: string) => async (ctx) => {
      if (n === "gate.release") await ctx.call("chat.post" as never, input as never, { approvalToken: "apv", onBehalfOf: "usr_dana" });
      return {};
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    chatPeople: () => people,
    carriedReads: () => ["doc:1"],
    carriedWordsShut: async (_s, why) => (why.seen?.includes("doc:1") ? "open" : "ask"),
    gate: {
      required: async () => null,
      verify: () => true,
      park: async () => ({ taskId: "tsk_1" }),
      resume: async () => ({ ...agent, closedWords: true }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  });
  const call = async (): Promise<string> => (await invoke("chat.post" as never, input as never, agent)).status;
  assert.equal(await call(), "held");
  await invoke("gate.release" as never, {}, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } });
  assert.notEqual(await call(), "held", "the yes is kept");
  people = "usr_dana,usr_noah";
  assert.equal(await call(), "held", "Noah joined after the yes");
});
