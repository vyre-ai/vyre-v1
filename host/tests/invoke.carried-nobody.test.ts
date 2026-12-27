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

function door(owner: string | undefined, verdict: "ask" | "shut", actingFor?: string, real = false, chats: string[] = []): { deps: InvokeDeps; named: Array<readonly string[] | undefined>; close: () => void; read: (at: string) => void; look: (ownLook?: CtxSeed["ownLook"]) => Promise<unknown>; approve: (body?: string) => Promise<unknown>; write: (body?: string) => Promise<{ status: string }>; asked: Array<string | undefined>; parked: Array<string | undefined>; ran: string[] } {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "svc_nightly", kind: "svc", status: "active", name: "Nightly", owner: "usr_dana" });
  s.putPrincipal({ id: "agt_night", kind: "agent", status: "active", name: "Night" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_night", "svc_nightly"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const asked: Array<string | undefined> = [];
  const parked: Array<string | undefined> = [];
  const ran: string[] = [];
  const named: Array<readonly string[] | undefined> = [];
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
      park: async (a: { seed: CtxSeed }) => (parked.push(a.seed.actingFor), named.push(a.seed.closedFacts), { taskId: "tsk_1" }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_night" }, ...(actingFor === undefined ? {} : { actingFor }), thread: "thr_1" };
  const invoke = createInvoke(deps);
  const run = (more: Partial<CtxSeed>, body = "words"): Promise<{ status: string }> => invoke("tasks.say" as never, { threadId: "thr_guest", body } as never, { ...seed, ...more });
  return { deps, named, close: () => void (closed = true), look: (ownLook) => invoke("tasks.look" as never, {} as never, { ...seed, thread: ownLook ? `thr_${ownLook.cap}` : "thr_look", ownLook }), write: (body?: string) => run({}, body), approve: (body?: string) => run({ approval: "yes" }, body), read: (at) => reads.push(at), asked, parked, ran };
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

test("the facts from memory that counted are named in the question, and a yes covers those alone", async () => {
  const d = door("usr_dana", "ask");
  const seen: string[][] = [];
  let counts = ["^handed:fact:fct_a"];
  d.deps.carriedWordsShut = async (_seed, why) => {
    seen.push([...(why.seen ?? [])]);
    assert.equal((why.input as { body: string }).body, "words", "the check is given the words themselves");
    const left = counts.filter((k) => !why.seen?.includes(k));
    why.counted?.(left, left.map((k) => `text of ${k.split(":").at(-1)}`));
    return left.length > 0 ? "ask" : "open";
  };
  assert.equal((await d.write()).status, "held");
  assert.deepEqual(d.named, [["text of fct_a"]]);
  await d.approve();
  assert.equal((await d.write()).status, "ok");
  counts = ["^handed:fact:fct_a", "^handed:fact:fct_b"];
  assert.equal((await d.write()).status, "held", "another fact asks again");
  assert.deepEqual(d.named.at(-1), ["text of fct_b"]);
});

/** The same door with other actions behind it, and what the check is given for each. */
function doorFor(name: string, over: Partial<CapabilityDef>) {
  const d = door("usr_dana", "ask", "usr_dana");
  const given: Array<Record<string, unknown>> = [];
  const c = { ...cap(name, "write"), ...over } as CapabilityDef;
  d.deps.caps = indexCapabilities([c]);
  d.deps.carriedReads = () => ["channel:one"];
  d.deps.carriedWordsShut = async (_s, why) => (given.push(why as unknown as Record<string, unknown>), "open");
  const run = (input: unknown) => createInvoke(d.deps)(name as never, input as never, { space: "spc_1", principal: { kind: "agent", id: "agt_night" }, actingFor: "usr_dana", thread: "thr_1" });
  return { given, run, deps: d.deps };
}
const ids = (...names: string[]) => ({ input: { type: "object", properties: Object.fromEntries(names.map((n) => [n, { type: "string" }])) } }) as unknown as Partial<CapabilityDef>;

test("a file that is copied or moved is compared by what is in it, not by where it goes", async () => {
  // a copy leaves its older versions and comments behind, a move takes them along
  for (const [name, past] of [["files.copy", { fresh: true }], ["files.move", {}]] as const) {
    const d = doorFor(name, ids("fileId", "toFolderId"));
    await d.run({ fileId: "fil_a", toFolderId: "fld_b" });
    assert.deepEqual(d.given[0]?.["from"], { files: ["fil_a"], unread: false, ...past }, name);
    assert.equal(typeof d.given[0]?.["counted"], "function", name);
  }
});

test("a new page is made for its person alone, so no fact counts; on a page that is there already they do", async () => {
  for (const [there, counts] of [[[], false], [["sit_1"], true]] as const) {
    const d = doorFor("sites.artifact_publish", ids("title", "folderId"));
    d.deps.landsOn = async () => there;
    await d.run({ title: "Plan", folderId: "fld_a" });
    assert.equal(d.given.length, 1);
    assert.equal(typeof d.given[0]?.["counted"] === "function", counts);
  }
});
test("a post or a task has the facts from memory compared, and its own check keeps judging what was read", async () => {
  for (const name of ["chat.post", "tasks.create", "chat.question.ask", "chat.plan.propose"]) {
    const d = doorFor(name, ids("threadId", "body"));
    await d.run({ threadId: "thr_guest", body: "words" });
    assert.equal(d.given[0]?.["factsOnly"], true, name);
    assert.equal(d.given[0]?.["closed"], false, name);
    assert.equal(typeof d.given[0]?.["counted"], "function", name);
  }
  const m = doorFor("memory.remember", ids("text"));
  await m.run({ text: "words" });
  assert.equal(m.given.some((g) => g["factsOnly"] === true || g["closed"] === true), false, "saving to memory shows it to nobody new");
});
