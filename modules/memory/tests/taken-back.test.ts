// A person deletes a message of theirs: what was learned from it is gone, whichever way it was learned, whatever the nightly tidying made of it, and wherever the server stopped.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers } from "../impl.ts";
import { capture, factAccept, proposeFact } from "../handlers/facts.ts";
import { remember } from "../handlers/tools.ts";
import { maintain, setUpkeepModel } from "../handlers/upkeep.ts";
import type { UpkeepAction } from "../handlers/upkeep.ts";
import { asPerson, DAY, harness, seedFact } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const THREAD = "thr_private";
const DANA = "usr_dana";
const person = (id: string) => ({ kind: "person" as const, id });
const agent = { kind: "agent", id: "agt_intake" };
type Line = { messageId: string; threadSeq: number; author: { kind: string; id: string }; body: string };
const line = (n: number, body: string, author: { kind: string; id: string } = person(DANA)): Line => ({ messageId: `msg_${n}`, threadSeq: n, author, body });

afterEach(() => setUpkeepModel(null));

/** Dana's own chat with an agent that saves what it learns. */
function chat(lines: Line[]): Harness {
  return harness({
    admin: true,
    respond: {
      "threads.get": () => ({
        thread: { threadId: THREAD, kind: "chat", starter: DANA, agents: [{ agentId: "agt_intake", mode: "lead" }], members: [person(DANA)] },
      }),
      "agents.get": () => ({ agent: { folderId: "fld_intake", ownerId: "usr_boss", captureMode: "auto" } }),
      "chat.messages.list": (i) => ({ messages: lines.filter((m) => i["after"] === undefined || m.threadSeq > Number(i["after"])), hasMore: false }),
      "engine.models.list": () => ({ models: [{ provider: "openrouter", model: "google/gemini-flash-lite", allowed: true, pricing: { prompt: "0.0000001", completion: "0.0000004" } }] }),
      "files.write": () => ({}),
    },
  });
}
const byRules = { threadId: THREAD, reason: "turn" as const, agentId: "agt_intake" };
const byModel = { ...byRules, account: { ref: "#Dana", driver: "openrouter", kind: "api_key", payer: DANA } as never };
const answers = (h: Harness, ops: unknown[], first?: () => Promise<unknown>): void => {
  h.respond["engine.complete"] = async () => {
    await first?.();
    return { text: JSON.stringify({ ops }), tokensIn: 100, tokensOut: 10 };
  };
};

/** Set by the host on a call the chat itself makes while it deletes a message. */
const byDelete = { depth: 1, callerCap: "chat.delete_message", callerModule: "chat" };
const remove = (h: Harness, messageId: string) =>
  (handlers["memory.source_removed"] as unknown as (c: unknown, i: unknown) => Promise<{ dropped: number }>)({ ...h.ctx, ...byDelete }, { threadId: THREAD, messageId });
/** The host hands over the event from the log, as itself. */
const fromLog = async (h: Harness, messageId: string, actor = DANA): Promise<Harness> => {
  const host = asPerson(h, { kind: "service", id: "svc_host" } as never);
  const all = consumers as unknown as Record<string, { on: string[]; run: (c: unknown, e: unknown) => Promise<void> } | undefined>;
  for (const c of Object.values(all))
    if (c?.on.includes("message.deleted")) await c.run(host.ctx, { name: "message.deleted", seq: 1, actor, payload: { threadId: THREAD, messageId } });
  return host;
};
const current = (h: Harness): number => Number(h.rows("SELECT COUNT(*) AS n FROM memory_facts WHERE status IN ('current', 'proposed')")[0]!["n"]);
const status = (h: Harness, id: string): unknown => h.rows("SELECT status FROM memory_facts WHERE id = ?", id)[0]?.["status"];
const link = (h: Harness, id: string, kind: string, ref: string): void => void h.db.run("INSERT INTO memory_fact_links (fact_id, kind, ref) VALUES (?, ?, ?)", id, kind, ref);

test("what an agent learned in a person's own chat goes with the message", async () => {
  const h = chat([line(1, "I prefer purple folders for client invoices.")]);
  await capture(h.ctx, byRules);
  assert.equal(current(h), 1);
  assert.deepEqual(await remove(h, "msg_1"), { dropped: 1 });
  assert.equal(current(h), 0);
  assert.deepEqual(await remove(h, "msg_1"), { dropped: 0 }, "asked again, there is nothing left to do");
});

test("facts stored before the message was written on them are found by their link, or by the key of their capture; another message's fact stays", async () => {
  const h = harness();
  for (const id of ["fct_link", "fct_key", "fct_other"]) seedFact(h, { id, layer: "person", text: `I like ${id}.`, sourcePerson: DANA });
  link(h, "fct_link", "message", "msg_1");
  link(h, "fct_key", "capture", `${THREAD}:msg_1:0`);
  link(h, "fct_other", "message", "msg_10");
  link(h, "fct_other", "capture", `${THREAD}:msg_10:0`);
  assert.deepEqual(await remove(h, "msg_1"), { dropped: 2 });
  assert.deepEqual([status(h, "fct_link"), status(h, "fct_key"), status(h, "fct_other")], ["removed", "removed", "current"]);
});

test("a lesson taken from a correction goes with the correction", async () => {
  const h = chat([line(1, "The total is below.", agent), line(2, "No, always put the number first.")]);
  answers(h, [{ op: "lesson", line: 2, text: "Always put the number first.", how: "rewrite" }]);
  await capture(h.ctx, byModel);
  assert.equal(h.rows("SELECT id FROM memory_facts WHERE kind = 'lesson' AND status = 'current'").length, 1);
  assert.equal((await remove(h, "msg_2")).dropped, 1);
  assert.equal(current(h), 0);
});

/** Three statements in a row, each in the place of the one before, said in msg_1, msg_2 and msg_3. */
function chain(): Harness {
  const h = harness();
  [1, 2, 3].forEach((n) => {
    seedFact(h, { id: `fct_${n}`, layer: "person", text: `I start at ${n}.`, sourcePerson: DANA, status: n === 3 ? "current" : "closed" });
    link(h, `fct_${n}`, "message", `msg_${n}`);
    if (n > 1) h.db.run("UPDATE memory_facts SET replaces = ? WHERE id = ?", `fct_${n - 1}`, `fct_${n}`);
  });
  return h;
}
const three = (h: Harness) => ["fct_1", "fct_2", "fct_3"].map((id) => status(h, id));

test("the newest statement deleted: the one before it holds again, past any that is deleted too", async () => {
  const last = chain();
  await remove(last, "msg_3");
  assert.deepEqual(three(last), ["closed", "current", "removed"]);
  const both = chain();
  await remove(both, "msg_2");
  assert.deepEqual(three(both), ["closed", "removed", "current"], "an old statement deleted changes nothing about what holds now");
  await remove(both, "msg_3");
  assert.deepEqual(three(both), ["current", "removed", "removed"]);
});

test("a message deleted while the model is still learning from it leaves nothing, and changes nothing that was known", async () => {
  const h = chat([line(1, "I moved: I now prefer green folders. I like tea."), line(2, "I also like coffee.")]);
  seedFact(h, { id: "fct_blue", layer: "person", agentId: "agt_intake", text: "I prefer blue folders.", sourcePerson: DANA });
  seedFact(h, { id: "fct_milk", layer: "person", agentId: "agt_intake", text: "I like milk.", sourcePerson: DANA });
  answers(
    h,
    [
      { op: "update", id: "fct_blue", line: 1, text: "I prefer green folders." },
      { op: "close", id: "fct_milk", line: 1 },
      { op: "add", line: 1, text: "I like tea.", kind: "preference" },
      { op: "add", line: 2, text: "I like coffee.", kind: "preference" },
    ],
    () => remove(h, "msg_1"),
  );
  assert.equal((await capture(h.ctx, byModel)).via, "model");
  assert.deepEqual([status(h, "fct_blue"), status(h, "fct_milk")], ["current", "current"]);
  assert.equal(current(h), 3, "blue, milk and the coffee of the other message");
});

test("the same when the model fails and the rules read the lines", async () => {
  const h = chat([line(1, "The total is below.", agent), line(2, "No, always put the number first."), line(3, "I prefer purple folders.")]);
  h.respond["engine.complete"] = async () => {
    await remove(h, "msg_2");
    await remove(h, "msg_3");
    throw new Error("the provider is away");
  };
  assert.equal((await capture(h.ctx, byModel)).via, "rules");
  assert.equal(current(h), 0);
});

test("the same while a closed chat is read", async () => {
  const run = async (deletes: boolean): Promise<number> => {
    const h = chat([line(1, "I prefer purple folders for client invoices.")]);
    h.respond["gate.text.outside"] = async () => {
      if (deletes) await remove(h, "msg_1");
      return { outside: [] };
    };
    await capture(h.ctx, { threadId: THREAD, reason: "closed" });
    return current(h);
  };
  assert.equal(await run(false), 1);
  assert.equal(await run(true), 0);
});

test("nobody keeps memory from learning what somebody else said", async () => {
  const h = chat([line(1, "I prefer purple folders for client invoices.")]);
  await remove(asPerson(h, person("usr_omar")), "msg_1");
  await fromLog(h, "msg_1", "usr_omar");
  await capture(h.ctx, byRules);
  assert.equal(current(h), 1);
  await fromLog(h, "msg_1", "usr_omar");
  assert.equal(current(h), 1, "and what was learned stays");
});

test("the server stopped before memory was asked: the log tells it, under the name of the person who deleted", async () => {
  const h = chat([line(1, "I prefer purple folders for client invoices.")]);
  await capture(h.ctx, byRules);
  const host = await fromLog(h, "msg_1");
  assert.equal(current(h), 0);
  assert.deepEqual(h.rows("SELECT actor, actor_kind FROM memory_trail WHERE action = 'delete'"), [{ actor: DANA, actor_kind: "person" }]);
  assert.equal(host.named("memory.removed").length, 1);
  assert.equal((await fromLog(h, "msg_1")).named("memory.removed").length, 0, "told twice, done once");
});

test("the server stopped halfway through forgetting: told again, it finishes", async () => {
  // stop at every write in turn; what is true at the end is the same each time
  for (let stop = 1, done = false; !done; stop++) {
    assert.ok(stop < 60, "it ends");
    const h = chain();
    const run = h.ctx.db.run.bind(h.ctx.db);
    let n = 0;
    const db = { ...h.ctx.db, all: h.ctx.db.all.bind(h.ctx.db), run: (sql: string, ...a: unknown[]) => {
      if (++n === stop) throw new Error("the server stopped");
      return run(sql, ...(a as never[]));
    } };
    done = await remove({ ...h, ctx: { ...h.ctx, db } } as Harness, "msg_3").then(() => true, (e: Error) => (assert.match(e.message, /the server stopped/), false));
    await fromLog(h, "msg_3");
    assert.deepEqual(three(h), ["closed", "current", "removed"], `stopped at write ${stop}`);
  }
});

const shared = (h: Harness, id: string, text: string, messageId: string): void => {
  seedFact(h, { id, layer: "space", text, kind: "decision", learnedAt: h.clock.t - 3 * DAY, sourcePerson: DANA });
  link(h, id, "message", messageId);
};
const tidy = async (h: Harness, action: UpkeepAction): Promise<void> => {
  setUpkeepModel(async () => ({ actions: [action], usage: { inTokens: 1, outTokens: 1 } }));
  await maintain(h.ctx, {});
};
const live = (h: Harness): unknown[] => h.rows("SELECT text FROM memory_facts WHERE status = 'current' ORDER BY id").map((r) => r["text"]);

const ways: Record<string, UpkeepAction> = {
  "in other words": { type: "correct", id: "fct_a", text: "Talks happen each Monday" },
  "joined with another": { type: "merge", keep: "fct_a", drop: ["fct_b"], text: "Talks are on Monday, invoices on Friday" },
  "joined into another": { type: "merge", keep: "fct_b", drop: ["fct_a"], text: "Invoices on Friday, talks on Monday" },
  "as a pattern": { type: "create", text: "Weeks open with talks", from: ["fct_a", "fct_b"] },
};
for (const [how, action] of Object.entries(ways))
  test(`what the nightly tidying wrote from it goes too, and what another message said holds again: ${how}`, async () => {
    const h = chat([]);
    shared(h, "fct_a", "Talks are on Monday", "msg_1");
    shared(h, "fct_b", "Invoices go out on Friday", "msg_2");
    await tidy(h, action);
    assert.notDeepEqual(live(h), ["Talks are on Monday", "Invoices go out on Friday"], "the tidying changed something");
    await remove(h, "msg_1");
    assert.deepEqual(live(h), ["Invoices go out on Friday"]);
  });

/** The agent answers Dana's messages `ids` and saves with its own tool. `turn` is what the host itself puts on the call. */
function answering(ids: string[], o: { person?: string; turn?: Record<string, unknown>; members?: string[] } = {}): Harness {
  const h = harness({
    principal: agent as never,
    actingFor: DANA,
    respond: {
      "threads.get": () => ({ thread: { threadId: THREAD, kind: "chat", starter: DANA, members: (o.members ?? [DANA]).map(person) } }),
      "chat.messages.list": () => ({ messages: [] }),
      "agents.get": () => ({ agent: { folderId: "fld_intake", ownerId: "usr_boss", captureMode: "auto" } }),
      "engine.turn.asked_by": () =>
        ids.length === 0 ? { kind: "wake", routine: false } : { kind: "message", routine: false, askedBy: { person: o.person ?? DANA, messageIds: ids, at: 1 } },
    },
  });
  Object.assign(h.ctx, { thread: THREAD, ...(o.turn ? { turn: o.turn } : {}) });
  return h;
}
const dana = (h: Harness): Harness => asPerson(h, person(DANA));
const teal = { layer: "person" as const, kind: "preference", text: "Dana wants teal folders." };
const saves: Record<string, (h: Harness) => Promise<unknown>> = {
  "memory_remember": (h) => remember(h.ctx, { ...teal, threadId: THREAD }),
  "memory_remember, no chat named": (h) => remember(h.ctx, teal),
  "memory_propose_fact": (h) => proposeFact(h.ctx, { ...teal, sourceKind: "chat", sourceRef: THREAD }),
};
for (const [how, save] of Object.entries(saves)) {
  test(`what an agent saved with its own tool goes with the message it was answering: ${how}`, async () => {
    const h = answering(["msg_1", "msg_2"]);
    await save(h);
    assert.equal(current(h), 1);
    assert.deepEqual(await remove(dana(h), "msg_9"), { dropped: 0 }, "another message changes nothing");
    assert.deepEqual(await remove(dana(h), "msg_2"), { dropped: 1 });
    assert.equal(current(h), 0);
  });

  test(`deleted before the agent saves: nothing is kept, and the agent is told: ${how}`, async () => {
    const h = answering(["msg_1"]);
    await remove(dana(h), "msg_1");
    await assert.rejects(save(h), /was deleted/);
    assert.equal(current(h), 0);
  });
}

test("the engine has let the deleted message go already: the host still says which one started the turn", async () => {
  const h = answering([], { turn: { kind: "message", messageId: "msg_1", authorKind: "person", authorId: DANA } });
  await remove(dana(h), "msg_1");
  await assert.rejects(proposeFact(h.ctx, { ...teal, sourceKind: "chat", sourceRef: THREAD }), /was deleted/);
  assert.equal(current(h), 0);
});

test("shared memory an agent saved goes with the message too, and nothing is kept when it is deleted during the save", async () => {
  const say = { layer: "space" as const, kind: "decision", text: "Talks are on Monday.", sourceKind: "chat" as const, sourceRef: THREAD };
  const h = answering(["msg_1"], { members: [DANA, "usr_omar"] });
  await proposeFact(h.ctx, say);
  assert.equal(current(h), 1);
  assert.deepEqual(await remove(dana(h), "msg_1"), { dropped: 1 });
  // deleted at each place where the save waits for something
  for (let at = 1, waits = 1; at <= waits; at++) {
    const w = answering(["msg_1"], { members: [DANA, "usr_omar"] });
    const inner = w.ctx.call.bind(w.ctx);
    let n = 0;
    w.ctx.call = async (cap, input) => {
      const out = await inner(cap, input);
      if (++n === at) await remove(dana(w), "msg_1");
      return out;
    };
    await proposeFact(w.ctx, say).catch((e: Error) => assert.match(e.message, /was deleted/));
    waits = Math.max(waits, n);
    assert.equal(current(w), 0, `deleted during wait ${at}`);
  }
});

test("a fact deleted with its message while a yes to it is being checked does not come back", async () => {
  const h = harness();
  seedFact(h, { id: "fct_1", layer: "space", text: "Talks are on Monday.", sourcePerson: DANA, status: "proposed" });
  link(h, "fct_1", "message", "msg_1");
  h.ctx.authorize = ((was) => (...a: Parameters<typeof was>) => was(...a))(h.ctx.authorize);
  const yes = factAccept(h.ctx, { factId: "fct_1" });
  await remove(h, "msg_1");
  await yes.catch((e: Error) => assert.match(e.message, /proposed/));
  assert.equal(status(h, "fct_1"), "removed");
});

test("a turn nobody asked for, or another person's message, is written on nothing", async () => {
  const omars = { kind: "message", messageId: "msg_1", authorKind: "person", authorId: "usr_omar" };
  for (const h of [answering([]), answering(["msg_1"], { person: "usr_omar" }), answering([], { turn: omars })]) {
    await proposeFact(h.ctx, { ...teal, sourceKind: "chat", sourceRef: THREAD });
    assert.equal(h.rows("SELECT 1 FROM memory_fact_links WHERE kind = 'message'").length, 0);
    assert.equal(current(h), 1);
  }
});

test("a save that cannot learn which message it answers keeps nothing, and says so", async () => {
  const h = answering(["msg_1"]);
  h.respond["engine.turn.asked_by"] = () => Promise.reject(new Error("the engine is away"));
  await assert.rejects(proposeFact(h.ctx, { ...teal, sourceKind: "chat", sourceRef: THREAD }), /the engine is away/);
  assert.equal(current(h), 0);
});

test("only the delete itself makes memory forget: a person, an agent or another module that names a message that stands is refused", async () => {
  const h = chat([line(1, "I prefer purple folders for client invoices.")]);
  await capture(h.ctx, byRules);
  const ask = (more: object) =>
    (handlers["memory.source_removed"] as unknown as (c: unknown, i: unknown) => Promise<unknown>)({ ...h.ctx, ...more }, { threadId: THREAD, messageId: "msg_1" });
  for (const by of [{}, { principal: agent, actingFor: DANA }, { ...byDelete, depth: 0 }, { ...byDelete, callerCap: "gate.release" }, { ...byDelete, callerModule: "app_x" }])
    await assert.rejects(ask(by), (e: { error?: { code?: string } }) => e.error?.code === "permission.no_grant");
  assert.equal(current(h), 1);
});
