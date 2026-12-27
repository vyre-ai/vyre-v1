// The reason an agent gives with an ask for access may come from something the person who decides may not open. They get it only when they may open all of it, asked again each time they look.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { forgetRead } from "../../../host/src/seams/answer-kept.ts";
import { asName } from "../../../host/src/seams/answer-names.ts";
import { clearReads, noteRead } from "../../../host/src/seams/answer-reads.ts";
import { handlers } from "../impl.ts";
import { resetAskLimit } from "../handlers/request.ts";
import { cardsFor } from "../handlers/request-cards.ts";
import { world } from "../fixtures/askworld.ts";

const FOLDER = { type: "folder", id: "fld_1" };
const AGENT = "agt_helper";
const WHY = "The limit is 310k";
const source = { type: "record", id: "rec_closed" };
type H = ReturnType<typeof world>["h"];
type Reads = readonly { type: string; id: string | null }[];

/** Who may not open the source. Changed by a test when somebody loses access. */
let shut = new Set<string>();
/** Chats one person has alone with agents. */
let alone = new Set<string>();
beforeEach(() => {
  resetAskLimit();
  [shut, alone] = [new Set(["usr_mgr"]), new Set()];
});

const people = ["usr_admin", "usr_maya", "usr_mgr", "usr_mgr2", "usr_other"];
const at = (h: H, who: string, kind = "person", actingFor?: string, extra: object = {}) =>
  Object.assign(h.as(who, kind as never, actingFor), {
    mayAll: (them: readonly string[], _a: unknown, r: { id: string | null }) => r.id !== source.id || them.every((p) => !shut.has(p)),
    nothingMissing: () => true,
    readsChat: (them: readonly string[]) => them.every((p) => p === "usr_maya"),
    aloneIn: (_p: string, id: string) => alone.has(id),
    everyone: () => [...people, "usr_gus"],
    members: () => people,
    ...extra,
  });

let chats = 0;
/** The agent asks for Maya, in a chat where it read these things for somebody. */
async function asks(h: H, reads: Reads, o: { readFor?: string; chat?: string | null; input?: object } = {}) {
  const thread = o.chat === undefined ? `thr_note${++chats}` : o.chat;
  if (thread !== null) for (const resource of reads) noteRead({ thread, agent: AGENT, asker: o.readFor ?? "usr_maya", resource });
  const ctx = at(h, AGENT, "agent", "usr_maya", thread === null ? {} : { thread });
  const out = await handlers["access.request"](ctx, { resource: FOLDER, level: "edit", note: WHY, idempotencyKey: `n${chats}`, ...o.input } as never);
  if (thread !== null) {
    clearReads(thread, AGENT, o.readFor ?? "usr_maya");
    for (const r of reads) if (r.id !== null) forgetRead(thread, AGENT, { type: r.type, id: r.id });
  }
  for (const e of h.events.filter((x) => x.name === "access.requested")) await cardsFor(h.as("svc_host", "service") as never, { payload: e.payload as Record<string, unknown> });
  return out.request;
}
const noteFor = async (h: H, who: string, mine = false): Promise<string | undefined> => {
  const { requests } = await handlers["access.requests.list"](at(h, who), { mine });
  assert.equal(requests.length, 1, `${who} has the ask itself`);
  return requests[0]!.note;
};
/** Everything the ask left behind outside its own row: cards, chat, events. */
const elsewhere = (h: H): string => JSON.stringify([h.calls, h.events, h.warnings]);

test("somebody who decides and may not open what the agent read gets the ask without the reason", async () => {
  const { h } = world();
  await asks(h, [source]);
  assert.equal(await noteFor(h, "usr_mgr"), undefined);
  assert.equal(await noteFor(h, "usr_maya", true), WHY, "the person it was made for has it");
  assert.ok(h.calls.some((c) => c.cap === "tasks.create"), "the card is made");
  assert.ok(h.calls.some((c) => c.cap === "chat.post"), "the ask is in the chat");
  assert.doesNotMatch(elsewhere(h), /310k/);
});

test("somebody who may open all of it reads the reason, until they lose it; a card never keeps it", async () => {
  const { h } = world();
  shut = new Set();
  await asks(h, [source]);
  assert.equal(await noteFor(h, "usr_mgr"), WHY);
  assert.doesNotMatch(elsewhere(h), /310k/);
  shut = new Set(["usr_mgr"]);
  assert.equal(await noteFor(h, "usr_mgr"), undefined);
});

test("a closed thing the agent only saw by name in a list closes the reason too", async () => {
  const { h } = world();
  await asks(h, [asName(source)]);
  assert.equal(await noteFor(h, "usr_mgr"), undefined);
});

test("an agent that read nothing gives its reason to whoever decides", async () => {
  const { h } = world();
  await asks(h, []);
  assert.equal(await noteFor(h, "usr_mgr"), WHY);
});

test("when nobody knows what the agent read, only its own person gets the reason", async () => {
  const { h } = world();
  shut = new Set();
  await asks(h, [], { chat: null });
  assert.equal(await noteFor(h, "usr_mgr"), undefined);
  assert.equal(await noteFor(h, "usr_maya", true), WHY);
});

test("what it read for somebody else in the same chat is closed to its own person too", async () => {
  const { h } = world();
  shut = new Set(["usr_maya"]);
  await asks(h, [source], { readFor: "usr_other" });
  assert.equal(await noteFor(h, "usr_maya", true), undefined);
  assert.equal(await noteFor(h, "usr_mgr"), WHY);
});

test("no agent reads the reason another agent wrote", async () => {
  const { h } = world();
  shut = new Set();
  await asks(h, [source]);
  const deciders = await handlers["access.requests.list"](at(h, "agt_mgr", "agent", "usr_mgr"), {});
  assert.equal(deciders.requests.length, 1);
  assert.doesNotMatch(JSON.stringify(deciders), /310k/);
  const again = await handlers["access.request"](at(h, "agt_second", "agent", "usr_maya", { thread: "thr_2" }), { resource: FOLDER, level: "edit", idempotencyKey: "x" });
  assert.doesNotMatch(JSON.stringify(again), /310k/);
});

test("asking again never passes on a new reason", async () => {
  const { h } = world();
  shut = new Set();
  await asks(h, []);
  await asks(h, [source], { input: { note: "Now it is 420k" } });
  assert.equal(await noteFor(h, "usr_mgr"), WHY);
  assert.doesNotMatch(elsewhere(h), /420k/);
});

test("the answer to the agent is the same for a thing that is open, hidden or not there", async () => {
  const said = async (id: string) => {
    resetAskLimit();
    const { id: _id, taskId: _task, resource: _r, at: _at, ...rest } = await asks(world().h, [source], { input: { resource: { type: "folder", id } } });
    return rest;
  };
  const open = await said("fld_1");
  assert.deepEqual(await said("fld_2"), open);
  assert.deepEqual(await said("fld_made_up"), open);
});

test("a step of an automation that asks for a person is held to what its agent had read", async () => {
  const { h } = world();
  const step = { stepRead: [{ person: "usr_maya", reads: [source] }] };
  await handlers["access.request"](at(h, "usr_maya", "person", undefined, step), { resource: FOLDER, level: "edit", note: WHY, idempotencyKey: "s" });
  assert.equal(await noteFor(h, "usr_mgr"), undefined);
  assert.doesNotMatch(elsewhere(h), /310k/);
});

test("the chat its person has alone with it does not close the reason; once somebody else was in it, it does", async () => {
  const { h } = world();
  alone = new Set(["thr_own"]);
  await asks(h, [{ type: "thread", id: "thr_own" }], { chat: "thr_own" });
  assert.equal(await noteFor(h, "usr_mgr"), WHY);
  alone = new Set();
  assert.equal(await noteFor(h, "usr_mgr"), undefined);
});
