// A quiet agent joins in (design parts 6 and 27): only when there is something new, only within its free time, and never while it works.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, NOW } from "../fixtures/harness.ts";
import { ensure } from "../projections.ts";
import { joinQuiet, notePosted, NOTE, QUIET_TABLE, TURN_TOKENS } from "../quiet-join.ts";
import { NEARLY_FULL_PCT, recordAccountLimits } from "../handlers/usage.ts";
import { ensureInfo } from "../handlers/extra/reply-info.ts";
import { takeHeldNotes, bindHeldNotes } from "../held-notes.ts";

const DEX = "agt_dex";
const ROOF = "prj_roof";
const DANA = "usr_dana";

function world(o: { share?: unknown; posts?: Array<{ by: string; at: number }>; work?: number } = {}) {
  bindHeldNotes(null);
  const h = harness();
  ensure(h.ctx.db);
  const posts = o.posts ?? [{ by: "agt_mira", at: NOW - 1_000 }];
  h.ctx.db.run(QUIET_TABLE);
  const note = (by: string, at: number): void => notePosted(h.ctx, { actor: by, at, payload: { projectId: ROOF } });
  for (const p of posts) note(p.by, p.at);
  const work = o.work ?? 1_000_000;
  const usage = (turnId: string, threadId: string, tokens: number): void => {
    h.ctx.db.run(
      "INSERT INTO engine_usage (turn_id, thread_id, agent_id, person_id, model, at, tokens_in, tokens_out, cost_micros, project_id) VALUES (?, ?, ?, ?, 'm', ?, ?, 0, 0, ?)",
      turnId,
      threadId,
      DEX,
      DANA,
      h.ctx.now() - 2_000,
      tokens,
      ROOF,
    );
  };
  if (work) usage("trn_work", "thr_work", work);
  const started: unknown[] = [];
  const woken: Array<{ threadId: string; agentId: string; routine?: boolean }> = [];
  const host = {
    call: async (cap: string, input: unknown): Promise<unknown> => {
      if (cap === "settings.get") return { row: { value: o.share ?? 5 } };
      if (cap === "threads.get") return { thread: {} };
      if (cap === "threads.start") {
        started.push(input);
        return { thread: { threadId: "thr_forum" } };
      }
      throw new Error(`unexpected ${cap}`);
    },
  };
  const engine = {
    engage() {},
    wake(threadId: string, agentId: string, opts: { routine?: boolean }) {
      woken.push({ threadId, agentId, routine: opts.routine });
      return 1;
    },
  } as unknown as Parameters<typeof joinQuiet>[2];
  const look = () => joinQuiet(h.ctx, host, engine, async () => {});
  return { h, look, woken, started, usage, note };
}

test("an idle agent with something new in its project's Forum gets one turn, in its own chat of that project", async () => {
  const w = world();
  assert.deepEqual(await w.look(), ["thr_forum"]);
  assert.deepEqual(w.woken, [{ threadId: "thr_forum", agentId: DEX, routine: true }]);
  assert.equal((w.started[0] as { projectId: string }).projectId, ROOF);
  assert.equal((w.started[0] as { scopeType: string }).scopeType, "forum", "a chat about the Forum is not listed among the person's chats");
  assert.deepEqual(takeHeldNotes("thr_forum", DEX), [NOTE]);
});

test("nothing is started when the only new posts are its own, or there are none", async () => {
  for (const posts of [[], [{ by: DEX, at: NOW - 1_000 }]]) {
    const w = world({ posts });
    assert.deepEqual(await w.look(), []);
    assert.deepEqual(w.started, []);
  }
});

test("an agent that did no work has no free time, and neither has one whose work was too small for a turn", async () => {
  for (const work of [0, TURN_TOKENS * 19]) assert.deepEqual(await world({ work }).look(), []);
});

test("free time that is used up waits until tomorrow", async () => {
  const w = world();
  await w.look();
  w.usage("trn_free", "thr_forum", 45_000);
  w.h.clock.t += 2 * 3_600_000;
  w.note("agt_mira", w.h.clock.t);
  assert.deepEqual(await w.look(), []);
});

test("it looks again only after an hour, and only for posts since its last look", async () => {
  const w = world();
  await w.look();
  w.h.clock.t += 60_000;
  w.note("agt_mira", w.h.clock.t);
  assert.deepEqual(await w.look(), []);
  w.h.clock.t += 3_600_000;
  assert.deepEqual(await w.look(), ["thr_forum"]);
  w.h.clock.t += 2 * 3_600_000;
  assert.deepEqual(await w.look(), []);
});

test("an agent in the middle of a turn is left alone", async () => {
  const w = world();
  w.h.ctx.db.run(
    "INSERT INTO engine_thread_queue (thread_id, qseq, kind, message_id, agent_id, from_principal, priority, state, enqueued_at, routine, steer) VALUES ('thr_work', 1, 'message', 'msg_1', ?, ?, 0, 'running', ?, 0, 0)",
    DEX,
    DANA,
    NOW,
  );
  assert.deepEqual(await w.look(), []);
});

test("a company that sets free time to 0 spends none", async () => {
  assert.deepEqual(await world({ share: 0 }).look(), []);
});

test("an agent whose plan is nearly full is not asked, so what is left stays for work", async () => {
  for (const [pct, asked] of [[NEARLY_FULL_PCT, 0], [NEARLY_FULL_PCT - 1, 1]] as const) {
    const w = world();
    ensureInfo(w.h.ctx.db);
    w.h.ctx.db.run("INSERT INTO engine_turn_info (turn_id, thread_id, info, updated_at) VALUES ('trn_work', 'thr_work', ?, ?)", JSON.stringify({ account: { ref: "#max" } }), NOW);
    recordAccountLimits(w.h.ctx.db, "#max", { window: "week", pct }, NOW);
    assert.equal((await w.look()).length, asked, `at ${pct}%`);
  }
});
