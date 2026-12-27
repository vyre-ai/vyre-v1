// What the door does with an agent's Forum post that others would read: no card, the checked version goes up, and what the agent looked up is refused, never asked, where a reader could not open it.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const POST = { v: 1, name: "forum.post", summary: "s", input: { type: "object", properties: { body: { type: "string" }, topic: { type: "string" }, topicId: { type: "string" } } }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "member", risk: "low", effects: "write", emits: [], idempotency: "natural", surfaces: {}, examples: [] } as unknown as CapabilityDef;
const CHECKED = { place: "everyone", topicId: "top_1", body: "The key is [taken out]." };

function door(readers: readonly string[] | null, words: "open" | "ask" = "open", what?: string) {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_night", kind: "agent", status: "active", name: "Night" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_night"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const parked: { input: unknown; what: string | undefined }[] = [];
  const heard: unknown[] = [];
  const ran: unknown[] = [];
  const deps: InvokeDeps = {
    caps: indexCapabilities([POST]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async (_ctx: unknown, input: unknown) => (ran.push(input), {}),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never,
    agentOwner: () => "usr_dana",
    membership: () => true,
    carriedReads: () => ["channel:closed"],
    carriedWordsShut: async (_seed, why) => (heard.push((why as { post?: unknown }).post), words),
    widerPost: async () => ({ input: CHECKED, readers, ...(what === undefined ? {} : { what }) }),
    gate: {
      required: async () => null,
      verify: () => true,
      park: async (a: { input: unknown; seed: CtxSeed }) => (parked.push({ input: a.input, what: a.seed.askWhat }), { taskId: "tsk_1" }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_night" }, actingFor: "usr_dana", thread: "thr_1" };
  const post = (): Promise<{ status: string }> => createInvoke(deps)("forum.post" as never, { place: "everyone", topic: "News", body: "The key is sk-secret." } as never, seed);
  return { post, parked, heard, ran };
}

test("a post others read goes up with no card, as the checked post and never the words and the topic name the agent sent", async () => {
  const d = door(null);
  assert.equal((await d.post()).status, "ok");
  assert.deepEqual(d.ran, [CHECKED]);
  assert.deepEqual(d.parked, [], "nobody is asked");
});

test("words a reader could not open are refused, not asked about, and the agent is told to leave them out", async () => {
  const d = door(null, "ask");
  await assert.rejects(d.post(), (e: unknown) => /Post it again without that part/.test(JSON.stringify(e, Object.getOwnPropertyNames(e))));
  assert.deepEqual([d.ran, d.parked], [[], []]);
});

test("the check for closed words hears who will read the post", async () => {
  for (const readers of [["usr_dana", "usr_ben"], null]) {
    const d = door(readers);
    await d.post();
    assert.deepEqual(d.heard, [{ cap: "forum.post", input: CHECKED, readers }]);
  }
});

test("from a chat that read outside words the post waits for one card with the checked post, and every post has its own", async () => {
  const d = door(null, undefined, "Post this in the Forum, for everyone who works here");
  assert.equal((await d.post()).status, "held");
  assert.equal((await d.post()).status, "held");
  assert.deepEqual(d.ran, []);
  assert.deepEqual(d.parked, [1, 2].map(() => ({ input: CHECKED, what: "Post this in the Forum, for everyone who works here" })));
});
