// The answer of a finished automation: in the chat it was made in while that is only theirs, else in the main chat, and once.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostCalls } from "../impl.ts";
import { insertMessage, membersOf } from "../projections.ts";
import { DANA, DRAFTER, INTAKE, assertEventsConform, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const calls = hostCalls as unknown as Record<string, (ctx: unknown, input: Loose) => Promise<Loose | null>>;
let n = 0;
const k = () => `a${++n}`;
const JOB = { automationId: "aut_day", runId: "run_1", ownerId: DANA, shared: false, agentId: INTAKE };

function world(alone = true) {
  const hn = harness({ calls: { "agents.get": (i) => ({ agent: { id: i["agentId"], name: "Intake" } }), "agents.assistant_of": () => null, "engine.turns.list": () => ({ turns: [] }) } });
  const host = { ...hn.as({ kind: "service", id: "svc_host" }), mayAll: () => true, aloneIn: () => alone };
  const main = async (): Promise<string> => (await h["threads.main"]!(hn.person(DANA), { agentId: INTAKE, idempotencyKey: k() })).thread.threadId;
  return {
    hn,
    main,
    home: (over: Loose = {}) => calls["chat.answer_home"]!(host, { ...JOB, ...over }),
    post: async (home: Loose, body = "Two calls today.") => calls["chat.answer_post"]!(host, { ...home, runId: JOB.runId, ownerId: DANA, body }),
    lines: () => hn.rows("SELECT id, \"thread\", author, kind, body, askedBy FROM chat_message WHERE body = 'Two calls today.' AND deleted_at IS NULL") as Loose[],
  };
}
/** A second chat of the two of them, beside the main one. */
async function second(w: ReturnType<typeof world>, agentIds: string[] = [INTAKE]): Promise<string> {
  await w.main();
  const { thread } = await h["threads.start"]!(w.hn.person(DANA), { kind: "chat", title: "Mornings", agentIds, idempotencyKey: k() });
  return thread.threadId as string;
}

test("it goes to the chat it was made in, as the agent, asked by the owner", async () => {
  const w = world();
  const made = await second(w);
  const home = (await w.home({ madeIn: made }))!;
  assert.deepEqual(home, { threadId: made, agentId: INTAKE });
  await w.post(home);
  assert.deepEqual(w.lines().map((l) => [l["thread"], l["author"], l["kind"], l["askedBy"]]), [[made, INTAKE, "agent", DANA]]);
  const event = w.hn.named("message.received").at(-1)!.payload;
  assert.equal(event["actingFor"], DANA);
  assert.equal(event["copy"], undefined, "a copy is left out of what the agent remembers");
  assert.deepEqual(assertEventsConform(w.hn), []);
});

test("a chat others can read, one that is gone, or none: their main chat", async () => {
  for (const [alone, madeIn] of [[false, "second"], [true, "thr_gone"], [true, undefined]] as const) {
    const w = world(alone);
    const made = madeIn === "second" ? await second(w) : madeIn;
    const home = (await w.home(made === undefined ? {} : { madeIn: made }))!;
    assert.equal(home["threadId"], await w.main());
    assert.ok(membersOf(w.hn.db, home["threadId"]).includes(DANA));
  }
});

test("a chat with a second agent in it: their main chat", async () => {
  const w = world();
  const made = await second(w, [INTAKE, DRAFTER]);
  assert.equal((await w.home({ madeIn: made }))!["threadId"], await w.main());
});

test("it is said once, also when its owner has deleted it", async () => {
  const w = world();
  const home = (await w.home())!;
  await w.post(home);
  await w.post(home);
  assert.equal(w.lines().length, 1);
  assert.equal(await w.home(), null);
  w.hn.db.run("UPDATE chat_message SET deleted_at = 1 WHERE id = ?", w.lines()[0]!["id"]);
  assert.equal(await w.home(), null);
  await w.post(home);
  assert.equal(w.lines().length, 0);
});

test("somebody who came in after the place was chosen does not get it", async () => {
  const w = world();
  const home = (await w.home())!;
  insertMessage(w.hn.ctx, home["threadId"], { author: DANA, kind: "text", body: "hi" });
  w.hn.db.run("INSERT INTO chat_thread_member (\"thread\", \"principal\", \"role\") SELECT \"thread\", 'usr_other', \"role\" FROM chat_thread_member WHERE \"thread\" = ? LIMIT 1", home["threadId"]);
  await assert.rejects(w.post(home));
  assert.deepEqual(w.lines(), []);
});

test("nobody to say it: nothing is made", async () => {
  const w = world();
  assert.equal(await w.home({ agentId: undefined }), null);
});
