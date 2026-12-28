// A run about a chat is as closed as the chat. Here the general rights say yes to everybody, as they do for a private channel, and only the chat (runChats, the host half) says who is in it.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, engine, HOUR } from "../fixtures/seed.ts";
import type { Caller } from "../fixtures/seed.ts";
import { sweepWaits, wake } from "../handlers/engine.ts";

const THREAD = `thr_${"b".repeat(32)}`;
const OPEN = `thr_${"c".repeat(32)}`;
const view = (_who: unknown, action: { perm: string | null; level: string }): boolean => action.perm === null && action.level === "view";
/** Bob may view everything; the chat lets in whoever is named. */
function world(inside: string[], rights = view) {
  const filed = new Map<string, string>();
  const asked: string[] = [];
  const h = harness({
    authorize: rights,
    runChats: {
      of: (id) => filed.get(id) ?? null,
      opens: async (who, thread) => (asked.push(`${who.id} ${thread}`), thread === OPEN || inside.includes(who.id)),
    },
  });
  return { h, filed, asked };
}
const routine = async (h: Harness): Promise<string> =>
  (await h.call("runs.start", { kind: "routine", name: "Quiet watcher", owner: alice.id }, engine)).runId;
const refused = async (p: Promise<unknown>, what: string): Promise<void> => {
  await assert.rejects(p, (e) => codeOf(e) === "permission.not_found", what);
};

test("a run in a private channel opens for who is in it, and the steps with it", async () => {
  for (const inside of [true, false]) {
    const { h, filed } = world(inside ? [alice.id, bob.id] : [alice.id]);
    const runId = await routine(h);
    filed.set(runId, THREAD);
    for (const cap of ["runs.get", "runs.steps"])
      if (inside) assert.ok(await h.call(cap, { runId }, bob), cap);
      else await refused(h.call(cap, { runId }, bob), cap);
    assert.ok((await h.call("runs.get", { runId }, alice)).run, "whose run it is");
  }
});

test("an agent is judged by the person it works for", async () => {
  const { h, filed, asked } = world([bob.id]);
  const runId = await routine(h);
  filed.set(runId, THREAD);
  const agent = { id: `agt_${"d".repeat(32)}`, kind: "agent" as const };
  assert.ok((await h.call("runs.get", { runId }, { ...agent, actingFor: bob.id })).run);
  assert.ok(asked.includes(`${bob.id} ${THREAD}`));
  assert.ok(asked.every((x) => x.startsWith(bob.id)), "the agent is not asked about by its own name");
  await refused(h.call("runs.get", { runId }, { ...agent, actingFor: "usr_cara" }), "for somebody outside");
});

test("a manager who is not in the channel finds none of its routine runs in a list, and is told how many", async () => {
  const { h, filed } = world([], () => true);
  const [shut, open] = [await routine(h), await routine(h)];
  filed.set(shut, THREAD).set(open, OPEN);
  const ids = (await h.call("runs.list", { scope: "all" }, bob)).runs.map((r: { runId?: string; id?: string }) => r.runId ?? r.id);
  assert.deepEqual(ids, [open]);
  assert.equal((await h.call("runs.count", { scope: "all" }, bob)).count, 1);
  assert.deepEqual((await h.call("runs.people_counts", {}, bob)).people, [{ person: alice.id, runs: 1 }]);
});

test("the work of an agent in a private channel is shown to nobody outside it, by its id, by its chat or by its key", async () => {
  for (const inside of [true, false]) {
    const { h } = world(inside ? [bob.id] : []);
    const root = (await h.call("runs.node.start", { kind: "turn", owner: alice.id, threadId: THREAD, name: "Pay" }, engine)).node;
    const found = await h.call("runs.tree.find", { threadId: THREAD }, bob);
    const byThread = (await h.call("runs.node.find", { threadIds: [THREAD] }, bob)).byThread;
    // in the chat he sees that work goes on, and nothing of what it was asked, though the general rights let him view any run
    assert.deepEqual(found.roots.map((r: { full: boolean }) => r.full), inside ? [false] : []);
    if (inside) assert.equal((await h.call("runs.node.get", { runId: root.id }, bob)).node.name, "A reply");
    assert.deepEqual(byThread, inside ? { [THREAD]: root.id } : {});
    for (const cap of ["runs.node.get", "runs.tree.get", "runs.events.list"])
      if (inside) assert.ok(await h.call(cap, { runId: root.id }, bob), cap);
      else await refused(h.call(cap, { runId: root.id }, bob), cap);
  }
});

test("a helper that works in a private channel is left out of a tree somebody may look at", async () => {
  const { h } = world([]);
  const root = (await h.call("runs.node.start", { kind: "turn", owner: alice.id, threadId: OPEN, name: "Review" }, engine)).node;
  await h.call("runs.node.start", { kind: "helper", owner: alice.id, parentRun: root.id, threadId: THREAD, name: "Pay", brief: { text: "x" } }, engine);
  const nodes = (await h.call("runs.tree.get", { runId: root.id }, bob)).nodes;
  assert.deepEqual(nodes.map((n: { id: string }) => n.id), [root.id]);
});

const manager = () => true;
const AGENT = `agt_${"e".repeat(32)}`;
const turnIn = async (h: Harness, threadId: string, more: Record<string, unknown> = {}): Promise<string> =>
  (await h.call("runs.node.start", { kind: "turn", owner: alice.id, threadId, name: "Pay cut", whoKind: "agent", whoId: AGENT, whoName: "Numa", running: true, ...more }, engine)).node.id;
const activity = (h: Harness, who = bob) => h.call("runs.activity.list", { scope: "all" }, who);

test("a manager outside a private chat opens none of the work there: not the run, not the tree, not its board or messages", async () => {
  const { h } = world([alice.id], manager);
  const id = await turnIn(h, THREAD);
  for (const cap of ["runs.node.get", "runs.tree.get", "runs.events.list", "runs.board.list", "runs.message.list"])
    await refused(h.call(cap, { runId: id }, bob), cap);
  await refused(h.call("runs.node.control", { runId: id, action: "pause" }, bob), "pause");
  assert.equal((await h.call("runs.node.get", { runId: id }, alice)).node.name, "Pay cut", "whose work it is");
});

test("a manager gets one short line for a piece of work and its helpers: which agent, since when, what it cost together, and no name", async () => {
  const { h } = world([], manager);
  const [top, seen] = [await turnIn(h, THREAD), await turnIn(h, OPEN, { name: "Open work" })];
  await h.call("runs.node.start", { kind: "helper", owner: alice.id, parentRun: top, threadId: THREAD, name: "Pay helper", brief: { text: "x" }, running: true }, engine);
  const got = await activity(h);
  assert.deepEqual(got.rows.map((r: { runId: string }) => r.runId), [seen]);
  assert.deepEqual(got.inPrivateChats, [{ runId: top, agentId: AGENT, agentName: "Numa", startedAt: got.inPrivateChats[0].startedAt, usdMicros: 0 }]);
  assert.doesNotMatch(JSON.stringify(got), new RegExp(`Pay|${THREAD}`));
  const own = await activity(world([bob.id], manager).h);
  assert.equal(own.inPrivateChats, undefined, "nothing going on, no lines");
});

test("a manager who is in the private chat sees the work itself, and no short line", async () => {
  const { h } = world([bob.id], manager);
  const id = await turnIn(h, THREAD);
  const got = await activity(h);
  assert.deepEqual([got.rows.map((r: { runId: string }) => r.runId), got.inPrivateChats], [[id], undefined]);
});

test("a helper in a private chat under work the manager may see gets a line of its own", async () => {
  const { h } = world([], manager);
  const top = await turnIn(h, OPEN);
  const sub = (await h.call("runs.node.start", { kind: "helper", owner: alice.id, parentRun: top, threadId: THREAD, name: "Pay helper", brief: { text: "x" }, running: true }, engine)).node.id;
  const got = await activity(h);
  assert.deepEqual([got.rows.map((r: { runId: string }) => r.runId), got.inPrivateChats.map((l: { runId: string }) => l.runId)], [[top], [sub]]);
});

test("the run of an automation in a private chat has a line, and Stop from it ends the run and tells nothing", async () => {
  const { h, filed } = world([alice.id], manager);
  const runId = (await h.call("runs.start", { kind: "automation", name: "Pay alarm", owner: alice.id }, engine)).runId;
  filed.set(runId, THREAD);
  assert.deepEqual((await activity(h)).inPrivateChats.map((l: { runId: string }) => l.runId), [runId]);
  await refused(h.call("runs.stop", { runId }, bob), "the stop that gives the run back");
  assert.deepEqual(await h.call("runs.node.control", { runId, action: "stop" }, bob), { nodes: [] });
  assert.equal((await h.call("runs.get", { runId }, alice)).run.status, "stopped");
  assert.equal((await activity(h)).inPrivateChats, undefined);
});

test("a routine and the reply it woke are one piece of work, so they have one line, and the routine has its own again when the reply is over", async () => {
  const { h, filed } = world([], manager);
  const runId = (await h.call("runs.start", { kind: "routine", name: "Pay watcher", owner: alice.id }, engine)).runId;
  filed.set(runId, THREAD);
  const lines = async (): Promise<string[]> => ((await activity(h)).inPrivateChats ?? []).map((l: { runId: string }) => l.runId);
  assert.deepEqual(await lines(), [runId], "before the reply begins");
  const reply = await turnIn(h, THREAD, { origin: { forRun: runId } });
  assert.deepEqual(await lines(), [reply]);
  await h.call("runs.node.move", { runId: reply, attempt: 1, to: "succeeded", why: "done" }, engine);
  assert.deepEqual(await lines(), [runId]);
});

test("only who manages runs can stop work in a private chat from outside", async () => {
  for (const [rights, may] of [[manager, true], [view, false]] as const) {
    const h = harness({
      authorize: rights,
      runChats: { of: () => null, opens: async (who) => who.id === alice.id },
      calls: { "engine.stop": async () => ({}) },
    });
    const id = await turnIn(h, THREAD);
    const stop = h.call("runs.node.control", { runId: id, action: "stop" }, bob);
    if (may) assert.deepEqual(await stop, { nodes: [] });
    else await refused(stop, "a member");
    assert.equal((await h.call("runs.node.get", { runId: id }, alice)).node.status, may ? "stopped" : "running");
  }
});

/** Work a manager may open, with one helper in the private chat: the helper asked something and wrote to the top. */
async function helperInside(inside: string[]) {
  const { h } = world(inside, manager);
  const top = await turnIn(h, OPEN);
  const sub = (await h.call("runs.node.start", { kind: "helper", owner: alice.id, parentRun: top, threadId: THREAD, name: "Pay helper", brief: { goal: "x" }, running: true }, engine)).node.id;
  const entryId = (await h.call("runs.board.put", { runId: sub, kind: "question", text: "Cut the pay?" }, engine)).entry.id;
  await h.call("runs.message.send", { runId: sub, to: top, body: "The pay is cut" }, engine);
  return { h, top, sub, entryId };
}

test("a manager outside a private chat reads the work above a helper in it, and nothing of the helper", async () => {
  for (const inside of [true, false]) {
    const { h, top, sub } = await helperInside(inside ? [bob.id] : []);
    const got = {
      tree: (await h.call("runs.tree.get", { runId: top }, bob)).nodes,
      events: (await h.call("runs.events.list", { runId: top }, bob)).events,
      board: (await h.call("runs.board.list", { runId: top, all: true }, bob)).entries,
      messages: (await h.call("runs.message.list", { runId: top, tree: true }, bob)).messages,
    };
    for (const [what, list] of Object.entries(got)) assert.equal(JSON.stringify(list).includes(sub), inside, what);
    assert.ok(got.tree.some((n: { id: string }) => n.id === top), "the work above stays");
  }
});

test("a manager outside a private chat opens, pauses and repeats no helper in it, and does not speak or answer there", async () => {
  const tries = (top: string, sub: string, entryId: string): Array<[string, Record<string, unknown>]> => [
    ["runs.node.get", { runId: sub }],
    ["runs.node.rerun", { runId: sub }],
    ["runs.board.put", { runId: sub, kind: "question", text: "Why?" }],
    ["runs.message.send", { runId: sub, to: top, body: "Hello" }],
    ["runs.board.answer", { runId: top, entryId, text: "Yes" }],
    ["runs.node.control", { runId: sub, action: "pause" }],
  ];
  for (const inside of [true, false]) {
    const { h, top, sub, entryId } = await helperInside(inside ? [bob.id] : []);
    for (const [cap, input] of tries(top, sub, entryId)) {
      // depth 0: his own press. The bench counts a call without it as one the server made
      const code = await h.call(cap, input, { ...bob, depth: 0 }).then(() => "ok", (e) => codeOf(e));
      if (inside) assert.notEqual(code, "permission.not_found", `${cap}, in the chat`);
      else assert.equal(code, "permission.not_found", `${cap}, outside`);
    }
  }
});

test("who does not manage runs can not stop the run of an automation in a private chat from outside", async () => {
  const { h, filed } = world([alice.id]);
  const runId = (await h.call("runs.start", { kind: "automation", name: "Pay alarm", owner: alice.id }, engine)).runId;
  filed.set(runId, THREAD);
  await assert.rejects(h.call("runs.node.control", { runId, action: "stop" }, bob));
  assert.notEqual((await h.call("runs.get", { runId }, alice)).run.status, "stopped");
});

const press = (who: Caller): Caller => ({ ...who, depth: 0 });
const numa = (actingFor?: string) => press({ id: AGENT, kind: "agent", ...(actingFor === undefined ? {} : { actingFor }) });
const answer = (p: Promise<unknown>): Promise<string> => p.then(() => "ok", (e: Error) => `${codeOf(e)} ${e.message}`);

test("somebody taken out of a private chat keeps one short line and Stop for work of their own there, and nothing more", async () => {
  for (const inside of [true, false]) {
    const { h, filed } = world(inside ? [alice.id] : [], () => false);
    const id = await turnIn(h, THREAD);
    const runId = await routine(h);
    filed.set(runId, THREAD);
    const me = press(alice);
    for (const [cap, input] of [
      ["runs.node.get", { runId: id }],
      ["runs.tree.get", { runId: id }],
      ["runs.events.list", { runId: id }],
      ["runs.board.put", { runId: id, kind: "question", text: "Why?" }],
      ["runs.get", { runId }],
      ["runs.steps", { runId }],
    ] as const)
      assert.equal((await answer(h.call(cap, input, me))).split(" ")[0], inside ? "ok" : "permission.not_found", `${cap}, ${inside ? "inside" : "outside"}`);
    assert.equal(JSON.stringify(await h.call("runs.list", { scope: "mine" }, me)).includes(runId), inside, "the list of their own runs");
    const mine = await h.call("runs.activity.list", { scope: "mine" }, me);
    assert.equal(mine.rows.some((r: { runId: string }) => r.runId === id), inside);
    const lines = (mine.inPrivateChats ?? []).map((l: { runId: string }) => l.runId).sort();
    assert.deepEqual(lines, inside ? [] : [id, runId].sort());
    if (inside) continue;
    assert.doesNotMatch(JSON.stringify(mine), new RegExp(`Pay|Quiet|${THREAD}`));
    assert.deepEqual(await h.call("runs.node.control", { runId, action: "stop" }, me), { nodes: [] });
    assert.deepEqual((await h.call("runs.activity.list", { scope: "mine" }, me)).inPrivateChats.map((l: { runId: string }) => l.runId), [id], "the stopped one is gone");
  }
});

test("the line of their own work names no work of somebody else", async () => {
  const { h, filed } = world([], () => false);
  await turnIn(h, THREAD, { owner: bob.id });
  const runId = (await h.call("runs.start", { kind: "routine", name: "His", owner: bob.id }, engine)).runId;
  filed.set(runId, THREAD);
  assert.equal((await h.call("runs.activity.list", { scope: "mine" }, press(alice))).inPrivateChats, undefined);
});

test("an agent inside a private chat puts no words into the work there for somebody outside it, and does its own job", async () => {
  const { h } = world([alice.id], () => false);
  const id = await turnIn(h, THREAD);
  const sub = (await h.call("runs.node.start", { kind: "helper", owner: alice.id, parentRun: id, threadId: THREAD, name: "Pay helper", brief: { goal: "x" }, running: true }, engine)).node.id;
  const entryId = (await h.call("runs.board.put", { runId: sub, kind: "question", text: "Cut the pay?" }, engine)).entry.id;
  for (const [who, may] of [[bob.id, false], [alice.id, true], [undefined, true]] as const)
    for (const [cap, input] of [
      ["runs.board.put", { runId: id, kind: "question", text: `Why, ${who}?` }],
      ["runs.message.send", { runId: id, to: sub, body: "Hello" }],
      ["runs.board.answer", { runId: id, entryId, text: "Yes" }],
    ] as const)
      assert.equal((await answer(h.call(cap, input, numa(who)))).split(" ")[0], may ? "ok" : "permission.not_found", `${cap} for ${who ?? "nobody"}`);
});

test("no message goes from open work to a helper in a private chat for somebody outside it, and the refusal is the one for a helper that is not there", async () => {
  for (const inside of [true, false]) {
    const { h, top, sub } = await helperInside(inside ? [bob.id] : []);
    for (const who of [press(bob), numa(bob.id)]) {
      const [shut, none] = [await answer(h.call("runs.message.send", { runId: top, to: sub, body: "Hello" }, who)), await answer(h.call("runs.message.send", { runId: top, to: "run_none", body: "Hello" }, who))];
      if (inside) assert.equal(shut, "ok");
      else assert.equal(shut, none, String(who.kind));
    }
    const got = (await h.call("runs.message.take", { runId: sub }, engine)).messages;
    assert.equal(got.length, inside ? 2 : 0, "what the helper received");
  }
});

test("private work keeps its line and Stop however much newer work there is", async () => {
  const { h } = world([], manager);
  const id = await turnIn(h, THREAD);
  for (let i = 0; i < 210; i++) await turnIn(h, OPEN, { name: `Open ${i}` });
  for (const limit of [1, 100, 200]) {
    const got = await h.call("runs.activity.list", { scope: "all", limit }, bob);
    assert.deepEqual([got.rows.length, got.inPrivateChats?.map((l: { runId: string }) => l.runId)], [limit, [id]]);
  }
});

test("comparing two tries leaves out the one in a private chat, and the work itself does not name it", async () => {
  for (const inside of [true, false]) {
    const { h } = world(inside ? [bob.id] : [], manager);
    const second = await turnIn(h, THREAD);
    const first = await turnIn(h, OPEN, { origin: { reruns: [{ seq: 1, at: 1, threadId: THREAD }] } });
    const sides = (await h.call("runs.node.compare", { runId: first }, press(bob))).sides;
    assert.equal(sides.length, inside ? 2 : 1);
    if (!inside) assert.doesNotMatch(JSON.stringify(sides), new RegExp(`${THREAD}|${second}`));
    for (const cap of ["runs.node.get", "runs.tree.get"]) assert.doesNotMatch(JSON.stringify(await h.call(cap, { runId: first }, press(bob))), new RegExp(THREAD), cap);
  }
});

test("the history of open work names no helper in a private chat: not in a message to it, nor when it began and ended", async () => {
  for (const rights of [manager, view])
    for (const inside of [true, false]) {
      const { h } = world(inside ? [bob.id] : [], rights);
      const top = await turnIn(h, OPEN);
      const sub = (await h.call("runs.node.start", { kind: "helper", owner: alice.id, parentRun: top, threadId: THREAD, name: "Pay helper", brief: { goal: "x" }, running: true }, engine)).node.id;
      await h.call("runs.message.send", { runId: top, to: sub, body: "The pay is cut" }, engine);
      const seen = JSON.stringify(await h.call("runs.events.list", { runId: top }, press(bob)));
      assert.ok(seen.includes(top), "the open work has a history");
      assert.equal(seen.includes(sub), inside, `${rights === manager ? "a manager" : "a member"}, ${inside ? "inside" : "outside"}`);
    }
});

test("nobody outside a private chat is told when the work there ends, or hangs work under it: the answer is the one for work that is not there", async () => {
  for (const inside of [true, false])
    for (const who of [press(bob), numa(bob.id)]) {
      const { h, filed } = world(inside ? [bob.id] : [], manager);
      const runId = await routine(h);
      filed.set(runId, THREAD);
      for (const asks of [
        (id: string) => h.call("runs.wait_for", { on: { run: id }, timeout: "1h" }, who),
        (id: string) => h.call("runs.start", { kind: "wait", name: "Mine", owner: bob.id, parentRun: id }, who),
      ]) {
        const [shut, none] = [await answer(asks(runId)), await answer(asks("run_none"))];
        assert.notEqual(none, "ok");
        assert.equal(shut, inside ? "ok" : none, `${who.kind}, ${inside ? "inside" : "outside"}`);
      }
    }
});

test("somebody taken out of a private chat while they wait for work there is not told how it ended: their wait runs out", async () => {
  for (const stays of [true, false])
    for (const who of [press(bob), numa(bob.id), numa()]) {
      const inside = [bob.id, AGENT];
      const { h, filed } = world(inside, manager);
      const runId = await routine(h);
      filed.set(runId, THREAD);
      const wait = (await h.call("runs.wait_for", { on: { run: runId }, timeout: "1h" }, who)).runId;
      if (!stays) inside.length = 0;
      await h.call("runs.node.control", { runId, action: "stop" }, alice);
      await h.engineRun(engine, (ctx) => wake(ctx, { type: "run.stopped", payload: { runId } }));
      await h.engineRun(engine, (ctx) => sweepWaits(ctx));
      const ends = async () => (await h.call("runs.get", { runId: wait }, engine)).run;
      assert.equal((await ends()).status, stays ? "succeeded" : "waiting", `${who.kind}, ${stays ? "still in the chat" : "taken out"}`);
      if (stays) continue;
      h.advance(HOUR + 1);
      await h.engineRun(engine, (ctx) => sweepWaits(ctx));
      assert.match((await ends()).summary, /^Timed out/);
    }
});

test("a wait whose person can not be checked, because they are suspended, stays open alone and every other wait ends", async () => {
  for (const by of ["event", "sweep"]) {
    let suspended = "";
    const filed = new Map<string, string>();
    const h = harness({
      authorize: manager,
      runChats: {
        of: (id) => filed.get(id) ?? null,
        opens: async (who) => {
          if (who.id === suspended) throw new Error("This account is suspended.");
          return true;
        },
      },
    });
    const runId = await routine(h);
    filed.set(runId, THREAD);
    const waits: string[] = [];
    for (const who of [alice, bob, alice]) waits.push((await h.call("runs.wait_for", { on: { run: runId }, timeout: "1h" }, press(who))).runId);
    suspended = bob.id;
    await h.call("runs.node.control", { runId, action: "stop" }, alice);
    const look = (): Promise<string[]> =>
      h.engineRun(engine, (ctx) => (by === "event" ? wake(ctx, { type: "run.stopped", payload: { runId } }) : sweepWaits(ctx)));
    assert.deepEqual((await look()).sort(), [waits[0], waits[2]].sort(), by);
    assert.equal((await h.call("runs.get", { runId: waits[1] }, engine)).run.status, "waiting", by);
    suspended = "";
    assert.deepEqual(await look(), [waits[1]], `${by}: it ends once they are back`);
  }
});

test("a second try that went into a private chat is not named to somebody outside it who presses again", async () => {
  for (const inside of [true, false]) {
    const { h } = world(inside ? [bob.id] : [], manager);
    const top = await turnIn(h, OPEN);
    const sub = (await h.call("runs.node.start", { kind: "helper", owner: alice.id, parentRun: top, threadId: OPEN, name: "Count", brief: { goal: "old" }, running: true, origin: { reruns: [{ seq: 1, at: 1, goal: "new", model: "", threadId: THREAD }] } }, engine)).node.id;
    await h.call("runs.node.move", { runId: sub, attempt: 1, to: "succeeded", why: "done" }, engine);
    const got = await h.call("runs.node.rerun", { runId: sub, goal: "new" }, press(bob)).then((x) => JSON.stringify(x), (e: Error) => `${JSON.stringify(e)} ${e.message}`);
    assert.equal(got.includes(THREAD), inside, got);
    if (!inside) assert.match(got, /already_started/);
  }
});

test("finished work of their own in a private chat they are out of is not listed and gets no line, and newer work there does not push older work out", async () => {
  for (const inside of [true, false]) {
    const { h } = world(inside ? [alice.id] : [], () => false);
    const end = async (id: string): Promise<void> => {
      h.advance(1);
      const { node } = await h.call("runs.node.get", { runId: id }, engine);
      await h.call("runs.node.move", { runId: id, attempt: node.attempt, to: "succeeded", why: "done" }, engine);
    };
    const open = await turnIn(h, OPEN);
    await end(open);
    const shut: string[] = [];
    for (let i = 0; i < 5; i++) shut.unshift(await turnIn(h, THREAD));
    for (const id of [...shut].reverse()) await end(id);
    const got = await h.call("runs.activity.list", { finished: true, limit: 2 }, press(alice));
    assert.deepEqual(got.rows.map((r: { runId: string }) => r.runId), inside ? shut.slice(0, 2) : [open]);
    assert.equal(got.inPrivateChats, undefined, "there is nothing to stop");
  }
});
