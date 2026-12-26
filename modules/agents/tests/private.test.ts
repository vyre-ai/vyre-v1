// Private agents (l-outsidepriv): a person's assistant and an outside agent they connected through /mcp are theirs alone. No one else lists, opens or reaches them, an admin's All in the Space
// included; a direct reach by id is refused in plain words; an owner or admin may still remove an outside agent from Console, without it being listed for them.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers } from "../impl.ts";
import { DANA, LEO, assertEventsConform, harness } from "../fixtures/harness.ts";
import { announcePrivacy } from "../handlers/crud.ts";
import type { Harness } from "../fixtures/harness.ts";
import { SPEECH_VOICES } from "../../../lib/speech.ts";
import { isPrivateAgent } from "../projections.ts";
import { oldAssistant } from "../fixtures/old-assistant.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
const connect = async (hn: Harness): Promise<string> =>
  (await h["agents.outside.connect"]!({ ...hn.ctx, depth: 1 }, { clientName: "Claude Code" })).agentId;
const ids = async (ctx: Harness["ctx"]): Promise<string[]> =>
  (await h["agents.list"]!(ctx, { teammates: "include", limit: 500 })).agents.map(
    (a: { agentId: string }) => a.agentId,
  );
const refusal = async (f: () => Promise<unknown>): Promise<{ code: string; message: string; reason?: string }> => {
  try {
    await f();
  } catch (e) {
    const x = (e as { error: { code: string; message: string; details?: { reason?: string } } }).error;
    return { code: x.code, message: x.message, ...(x.details?.reason ? { reason: x.details.reason } : {}) };
  }
  return { code: "none", message: "" };
};

test("an outside agent and an assistant are private; a Space agent is not", () => {
  assert.equal(isPrivateAgent({ kind: "agent", runtime: "outside" }), true);
  assert.equal(isPrivateAgent({ kind: "assistant", runtime: "vyre" }), true);
  assert.equal(isPrivateAgent({ kind: "agent", runtime: "vyre" }), false);
  assert.equal(isPrivateAgent({ kind: "teammate", runtime: "vyre" }), false);
});

test("another member, even an admin with All in the Space on, gets no row for the owner's outside agent or assistant", async () => {
  const hn = harness(); // everyone may do everything here: the admin case
  const simba = await connect(hn);
  const [assistant] = await oldAssistant(hn.person(DANA), {
    payload: { principalId: DANA, kind: "person", name: "Dana Reyes" },
  } as never);
  const plain = (await h["agents.create"]!(hn.ctx, { name: "Docs", idempotencyKey: "d" })).agent.agentId;
  const leo = hn.person(LEO);
  await h["agents.visibility.set"]!(leo, { all: true });
  const seen = await ids(leo);
  assert.equal(seen.includes(simba), false, "the outside agent is not listed");
  assert.equal(seen.includes(assistant!), false, "the assistant is not listed");
  assert.equal(seen.includes(plain), true, "a Space agent still is");
  const mine = await ids(hn.person(DANA));
  assert.ok(mine.includes(simba) && mine.includes(assistant!), "its person sees both");
});

test("a direct reach by id is answered like an id that is not there, and only the chat module is told more", async () => {
  const hn = harness();
  const simba = await connect(hn);
  const leo = hn.person(LEO);
  for (const cap of ["agents.get", "agents.status", "agents.summary"]) {
    assert.deepEqual(
      await refusal(() => h[cap]!(leo, { agentId: simba })),
      { code: "validation.not_found", message: "That agent does not exist." },
      cap,
    );
  }
  const from = (x: Record<string, unknown>) => refusal(() => h["agents.get"]!({ ...leo, ...x } as never, { agentId: simba }));
  assert.equal((await from({ depth: 1, callerModule: "chat" }) as { reason?: string }).reason, "private");
  assert.equal("reason" in (await from({ depth: 1, callerModule: "chat", forwarded: true })), false, "forwarded: the caller's own call");
  assert.equal("reason" in (await from({ depth: 1, callerModule: "goals" })), false, "another module passes its errors on");
  assert.equal("reason" in (await from({ depth: 0, callerModule: "chat" })), false);
  assert.deepEqual(await refusal(() => h["agents.get"]!(leo, { agentId: "agt_nothere" })), {
    code: "validation.not_found",
    message: "That agent does not exist.",
  });
});

test("an outside agent ends when its app is removed in Console; nobody else can delete it, an admin neither", async () => {
  const hn = harness();
  const simba = await connect(hn);
  hn.allowOnly(() => true); // an admin
  assert.equal(
    (await refusal(() => h["agents.delete"]!(hn.person(LEO), { agentId: simba }))).code,
    "validation.not_found",
  );
  const removed = (agentId: string) =>
    consumers["agents.client_removed"].run(hn.ctx, { payload: { agentId, by: LEO } });
  const plain = (await h["agents.create"]!(hn.ctx, { name: "Docs", idempotencyKey: "d" })).agent.agentId;
  assert.deepEqual(await removed(plain), [], "only an outside agent ends this way");
  assert.deepEqual(await removed(simba), [simba]);
  assert.deepEqual(
    hn.named("agent.deleted").map((e) => [e.subject, e.payload["by"]]),
    [[simba, LEO]],
    "it went to Trash, by the admin",
  );
  assert.deepEqual(await removed(simba), [], "told twice, done once");
});

test("an admin cannot reach someone's assistant to remove it, and the assistant still stays", async () => {
  const hn = harness();
  const [assistant] = await oldAssistant(hn.person(DANA), {
    payload: { principalId: DANA, kind: "person", name: "Dana Reyes" },
  } as never);
  assert.equal(
    (await refusal(() => h["agents.delete"]!(hn.person(LEO), { agentId: assistant! }))).code,
    "validation.not_found",
  );
});

test("access learns which agents are private: agent.created says so and agent.privacy_set follows; a Space agent says nothing", async () => {
  const hn = harness();
  const simba = await connect(hn);
  const [assistant] = await oldAssistant(hn.person(DANA), {
    payload: { principalId: DANA, kind: "person", name: "Dana Reyes" },
  } as never);
  const plain = (await h["agents.create"]!(hn.ctx, { name: "Docs", idempotencyKey: "d" })).agent.agentId;
  const created = new Map(hn.named("agent.created").map((e) => [e.subject, e.payload["private"]] as const));
  assert.deepEqual([created.get(simba), created.get(assistant!), created.get(plain)], [true, true, undefined]);
  assert.deepEqual(
    hn
      .named("agent.privacy_set")
      .map((e) => e.payload)
      .sort((a, b) => String(a["agentId"]).localeCompare(String(b["agentId"]))),
    [
      { agentId: simba, ownerId: DANA, private: true },
      { agentId: assistant!, ownerId: DANA, private: true, assistant: true },
    ].sort((a, b) => a.agentId.localeCompare(b.agentId)),
  );
  assert.deepEqual(assertEventsConform(hn), []);
});

test("at boot, a private agent made before access learnt of privacy is announced once", async () => {
  const hn = harness();
  const simba = await connect(hn);
  hn.db.run(`DELETE FROM agents_meta WHERE key = ?`, `privacy:${simba}`);
  hn.clear();
  assert.deepEqual(await announcePrivacy(hn.ctx), [simba]);
  assert.deepEqual(await announcePrivacy(hn.ctx), [], "once");
  assert.equal(hn.named("agent.privacy_set").length, 1);
});

test("picking a voice never names an agent the asker cannot see", async () => {
  const hn = harness();
  const simba = await connect(hn);
  await h["agents.update"]!(hn.ctx, { agentId: simba, patch: { voice: SPEECH_VOICES[0]!.id } });
  const leo = hn.person(LEO);
  const docs = (await h["agents.create"]!(leo, { name: "Docs", idempotencyKey: "d" })).agent.agentId;
  const r = await refusal(() => h["agents.update"]!(leo, { agentId: docs, patch: { voice: SPEECH_VOICES[0]!.id } }));
  assert.equal(r.reason, "voice_taken");
  assert.equal(r.message, "Another agent already has that voice. Pick another one.");
  const mine = (await h["agents.create"]!(hn.ctx, { name: "Intake", idempotencyKey: "i" })).agent.agentId;
  assert.match((await refusal(() => h["agents.update"]!(hn.ctx, { agentId: mine, patch: { voice: SPEECH_VOICES[0]!.id } }))).message, /Claude Code.* already has that voice/);
});

test("a chosen voice can be taken back to automatic, which is what Undo does after the first pick", async () => {
  const hn = harness();
  const id = (await h["agents.create"]!(hn.ctx, { name: "Intake", idempotencyKey: "i" })).agent.agentId;
  assert.equal((await h["agents.update"]!(hn.ctx, { agentId: id, patch: { voice: SPEECH_VOICES[0]!.id } })).agent.voice, SPEECH_VOICES[0]!.id);
  assert.equal((await h["agents.update"]!(hn.ctx, { agentId: id, patch: { voice: "" } })).agent.voice, undefined);
});

test("an agent in Trash: only the chat module is told, and only for a person who could see it", async () => {
  const hn = harness();
  const theirs = (await h["agents.create"]!(hn.ctx, { name: "Diary", idempotencyKey: "diary" })).agent.agentId;
  const outside = await connect(hn);
  await h["agents.delete"]!(hn.ctx, { agentId: theirs });
  await h["agents.delete"]!(hn.ctx, { agentId: outside });
  const chat = { depth: 1, callerModule: "chat" };
  const get = (ctx: Harness["ctx"], agentId: string) => refusal(() => h["agents.get"]!({ ...ctx, ...chat } as never, { agentId }));
  const gone = { code: "validation.not_found", message: "That agent does not exist." };
  assert.equal((await get(hn.ctx, theirs)).reason, "trash", "its owner is told it is in Trash");
  assert.equal((await refusal(() => h["agents.get"]!(hn.ctx, { agentId: theirs }))).reason, undefined, "a direct call is not");
  hn.allowOnly(() => false); // a member nobody shared it with
  assert.deepEqual(await get(hn.person(LEO), theirs), gone, "somebody else's hidden agent");
  assert.deepEqual(await get(hn.person(LEO), outside), gone, "somebody else's private agent");
});
