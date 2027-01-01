// A swarm spends no more than the person said yes to: only their press starts it, and the count, the waves, the ceiling, Stop, a restart and the helper's own start all hold.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { answered, claim, ended, findSwarm, helpersOf, instructionFor, recover, stopSwarm, type SwarmDeps } from "../swarm.ts";
import { HELPER_STEPS, metered, stepped } from "../swarm-meter.ts";
import { mayStop } from "../handlers/swarm.ts";

/** One swarm of four items, one to a helper, two at once, asked by usr_dana in thr_1. Only the server around it is faked. */
function world(o: { maxMicros?: number } = {}) {
  const pays = { kind: "subscription" };
  const raw = new DatabaseSync(":memory:");
  raw.exec("CREATE TABLE engine_turns (thread_id TEXT, state TEXT); CREATE TABLE engine_usage (thread_id TEXT, cost_micros INTEGER); CREATE TABLE engine_thread_queue (thread_id TEXT, state TEXT); CREATE TABLE engine_waits (thread_id TEXT)");
  const under: Array<{ threadId: string; title: string }> = [];
  raw.exec(fs.readFileSync(new URL("../migrations/0048_swarm.sql", import.meta.url), "utf8"));
  raw
    .prepare("INSERT INTO engine_swarm (id, thread_id, agent_id, asker, title, instruction, items_json, per_helper, at_once, max_micros, max_helpers, task_id, state, reported, at) VALUES ('swm_1', 'thr_1', 'agt_1', 'usr_dana', 'Count', 'Count it', ?, 1, 2, ?, 8, 'tsk_1', 'asked', 0, 1)")
    .run(JSON.stringify(["a.txt", "b.txt", "c.txt", "d.txt"]), o.maxMicros ?? null);
  const db = { all: (q: string, ...p: never[]) => raw.prepare(q).all(...p), run: (q: string, ...p: never[]) => void raw.prepare(q).run(...p) } as never;
  const started: Array<{ threadId: string; title: string; instruction: string; idempotencyKey: string }> = [];
  const posts: unknown[] = [];
  const stopped: string[] = [];
  const claims: boolean[] = [];
  let finisher = "usr_dana";
  let clock = 10;
  const d: SwarmDeps = {
    db,
    now: () => ++clock,
    call: async (cap, input) => {
      if (cap === "tasks.history") return { entries: [{ type: "completed", by: finisher }] };
      if (cap === "engine.stop_all") stopped.push((input as { threadId: string }).threadId);
      if (cap === "engine.account.resolve") return { accountRef: "acc_1" };
      if (cap === "engine.accounts.list") return { accounts: [{ ref: "acc_1", kind: pays.kind, title: "Mine" }] };
      return { helpers: (input as { threadId: string }).threadId === "thr_h1" ? under : [] };
    },
    // as chat.helper.start does: it asks the engine whether this start is a swarm's
    start: async (_agent, _person, input) => {
      claims.push((await claim(d, { threadId: input.threadId, title: input.title, instruction: input.instruction, key: input.idempotencyKey })).covered);
      started.push(input);
      return { helper: { threadId: `thr_h${started.length}` } };
    },
    post: async (_agent, post) => void posts.push(post),
    monthOver: async () => false,
    keep: () => {},
  };
  const press = (by = "usr_dana", to = "done") => ((finisher = by), answered(d, { taskId: "tsk_1", to }));
  const end = (n: number, state: "done" | "failed" = "done") =>
    ended(d, { threadId: `thr_h${n}`, parentThreadId: "thr_1", title: started[n - 1]!.title, state, text: `words of helper ${n}` });
  const swarm = () => findSwarm(db, "swm_1")!;
  const acted = (threadId: string) => raw.prepare("INSERT INTO engine_thread_acted (thread_id, at) VALUES (?, 1)").run(threadId);
  return { d, db, raw, press, end, swarm, started, posts, stopped, claims, pays, under, acted };
}

test("another person finishing the card starts nothing; the asker's press starts one wave", async () => {
  const w = world();
  await w.press("usr_eli");
  assert.equal(w.swarm().state, "asked");
  assert.equal(w.started.length, 0);
  await w.press();
  assert.deepEqual(w.claims, [true, true]);
  assert.equal(w.started.length, 2, "two at once");
});

test("a dismissed card cancels, and a later press starts nothing", async () => {
  const w = world();
  await w.press("usr_dana", "canceled");
  await w.press();
  assert.equal(w.swarm().state, "cancelled");
  assert.equal(w.started.length, 0);
});

test("a failed part is tried once more, and the lead is posted to once, at the end", async () => {
  const w = world();
  await w.press();
  await w.end(1, "failed");
  await w.end(2);
  assert.match(w.started[2]!.instruction, /a\.txt/, "part one again");
  await w.end(3, "failed");
  await w.end(4);
  assert.equal(w.posts.length, 0);
  await w.end(5);
  assert.equal(w.started.length, 5, "no third try");
  assert.equal(w.posts.length, 1);
  const post = w.posts[0] as { actingFor: string; threadId: string };
  assert.deepEqual([post.actingFor, post.threadId], ["usr_dana", "thr_1"]);
  assert.match(JSON.stringify(post), /words of helper 4/);
});

test("at the money ceiling no further helper starts", async () => {
  const w = world({ maxMicros: 500 });
  await w.press();
  w.raw.exec("INSERT INTO engine_usage VALUES ('thr_h1', 500)");
  await w.end(1);
  await w.end(2);
  assert.equal(w.started.length, 2);
  assert.deepEqual([w.swarm().state, w.swarm().why], ["stopped", "ceiling"]);
  assert.equal(w.posts.length, 1);
});

test("one Stop stops the running helpers, starts no other and wakes nobody", async () => {
  const w = world();
  await w.press();
  await stopSwarm(w.d, "swm_1");
  await w.end(1);
  await w.end(2);
  assert.deepEqual(w.stopped.sort(), ["thr_h1", "thr_h2"]);
  assert.equal(w.started.length, 2);
  assert.equal(w.posts.length, 0);
});

test("after a restart a lost helper is one failed try and a working one is left alone", async () => {
  const w = world();
  await w.press();
  w.raw.exec("INSERT INTO engine_thread_queue VALUES ('thr_h2', 'running')");
  await recover(w.d);
  assert.equal(w.started.length, 3);
  assert.match(w.started[2]!.instruction, /a\.txt/);
  assert.deepEqual(helpersOf(w.db, "swm_1").map((h) => h.state), ["failed", "running", "running"]);
});

test("the turn limit is passed only for the start under way, once, and for a member's helpers while there is a place", async () => {
  const w = world();
  await w.press();
  const again = w.started[0]!;
  assert.equal((await claim(w.d, { ...again, key: again.idempotencyKey })).covered, false, "used");
  const made = { threadId: "thr_1", title: "Mine", instruction: instructionFor(w.swarm(), 2), key: "swarm:swh_made_up" };
  assert.equal((await claim(w.d, made)).covered, false, "made up");
  assert.equal((await claim(w.d, { threadId: "thr_other", title: "Sub", instruction: "x" })).covered, false, "not a member's chat");
  // eight places: two taken, two kept for the parts not started
  const sub = { threadId: "thr_h1", title: "Sub", instruction: "x" };
  for (let i = 0; i < 4; i++) assert.equal((await claim(w.d, sub)).covered, true);
  const fifth = await claim(w.d, sub);
  assert.equal(fifth.covered, false);
  assert.ok(fifth.refused);
});

test("only the asker or an admin, in their own name, may stop it", async () => {
  const s = world().swarm();
  const may = (id: string, o: { kind?: string; actingFor?: string; admin?: boolean } = {}) =>
    mayStop({ principal: { kind: o.kind ?? "person", id }, actingFor: o.actingFor, space: "spc_1", authorize: async () => ({ effect: o.admin ? "allow" : "deny" }) } as never, s);
  assert.equal(await may("usr_dana"), true);
  assert.equal(await may("usr_eli"), false);
  assert.equal(await may("usr_eli", { admin: true }), true);
  assert.equal(await may("agt_1", { kind: "agent", actingFor: "usr_dana", admin: true }), false);
});

test("running helpers stop at the ceiling, and the lead still hears why", async () => {
  const w = world({ maxMicros: 500 });
  await w.press();
  await metered(w.d);
  assert.deepEqual(w.stopped, [], "under the ceiling");
  w.raw.exec("INSERT INTO engine_usage VALUES ('thr_h2', 600)");
  await metered(w.d);
  assert.deepEqual(w.stopped.sort(), ["thr_h1", "thr_h2"]);
  await w.end(1);
  await w.end(2);
  assert.equal(w.started.length, 2);
  assert.equal(w.posts.length, 1);
  assert.match(JSON.stringify(w.posts[0]), /money limit/);
});

test("a helper that made too many tool calls stops alone, and other chats are not counted", async () => {
  const w = world();
  await w.press();
  for (let i = 0; i < HELPER_STEPS - 1; i++) await stepped(w.d, "thr_h2");
  await stepped(w.d, "thr_1");
  assert.deepEqual(w.stopped, [], "one short of the bound");
  await stepped(w.d, "thr_h2");
  assert.deepEqual(w.stopped, ["thr_h2"]);
  assert.equal(w.swarm().state, "running");
});

test("a part that already changed something is never tried again, and the lead is told why", async () => {
  const w = world();
  await w.press();
  w.acted("thr_h1");
  await w.end(1, "failed");
  await w.end(2);
  await w.end(3);
  await w.end(4);
  assert.equal(w.started.length, 4, "four parts, no second try");
  assert.equal(w.started.filter((s) => s.instruction.includes("a.txt")).length, 1);
  assert.match(JSON.stringify(w.posts), /was not tried again/);
});

test("a card made on a plan has no money limit, so nothing starts once a plan no longer pays", async () => {
  const w = world();
  await w.press();
  w.pays.kind = "api_key";
  await w.end(1);
  assert.equal(w.started.length, 2);
  assert.equal(w.swarm().why, "paid");
});

test("a helper a member started is counted and stops at the same bound", async () => {
  const w = world();
  await w.press();
  assert.equal((await claim(w.d, { threadId: "thr_h1", title: "Look", instruction: "look" })).covered, true);
  w.under.push({ threadId: "thr_sub", title: "Look" });
  for (let i = 0; i < HELPER_STEPS - 1; i++) await stepped(w.d, "thr_sub");
  assert.deepEqual(w.stopped, []);
  await stepped(w.d, "thr_sub");
  assert.deepEqual(w.stopped, ["thr_sub"]);
});
