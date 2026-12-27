// A server killed right after it claimed a chat, before the work in it began, leaves the work in line and its claim beside it (found 27 Dec: one handoff of 1,000 stood still after a kill).
// @reads /modules/engine/migrations/0001_init.sql
import test from "node:test";
import assert from "node:assert/strict";
import { hostSeams, periodic } from "../impl.ts";
import { ensureRuntime } from "../runtime.ts";
import { bindEngine, sqlMessages, sqlQueue } from "../projections.ts";
import { harness, openRaw } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { LEASE_TTL_MS } from "../../../agent/src/turn-engine/lease.ts";
import type { EngineHostSeam } from "../runtime.ts";

const THREAD = "thr_claimed";
const THREADS = [
  { threadId: THREAD, kind: "chat", starter: "usr_dana", agents: [{ agentId: "agt_intake", mode: "lead" as const }] },
];
const FAMILY = "host:spc_enginetest";

/** A server that starts on what another one left: `claim` is the claim it finds, `queued` whether work already stood in line. */
async function started(t: { after: (f: () => void) => void }, o: { claim: string; queued: boolean }) {
  const raw = openRaw();
  const a = harness({ raw, threads: THREADS });
  let now = a.clock.t;
  if (o.queued) {
    const msg = sqlMessages(a.db, () => now).append({
      id: "msg_left1",
      threadId: THREAD,
      author: { kind: "person", id: "usr_dana" },
      mentions: [],
      depth: 0,
      body: "hello",
      at: now,
    } as never);
    sqlQueue(a.db, () => now).enqueue({
      threadId: THREAD,
      kind: "message",
      messageId: msg.id,
      agentId: "agt_intake",
      from: "usr_dana",
      priority: 1,
      enqueuedAt: now,
      routine: false,
      steer: false,
    });
  }
  const claim = (until: number): void => {
    a.db.run(
      `INSERT INTO engine_thread_lease (thread_id, holder, expires_at, turn_id) VALUES (?, ?, ?, NULL)
       ON CONFLICT (thread_id) DO UPDATE SET expires_at = excluded.expires_at`,
      THREAD,
      o.claim,
      until,
    );
  };
  sqlQueue(a.db, () => now).list(THREAD); // the tables are there
  claim(now + LEASE_TTL_MS);
  const b = harness({ raw, threads: THREADS });
  bindEngine(null);
  const p = scriptedProvider({
    script: [{ type: "text", text: "Hello." }, { type: "usage", inputTokens: 1, outputTokens: 1 }, { type: "done" }],
  });
  const host: EngineHostSeam = {
    holder: FAMILY,
    openSession: p.openSession,
    now: () => now,
    async call(cap) {
      if (cap === "engine.account.resolve")
        return { accountRef: "#Dana", payer: "usr_dana", reason: "starter", allowed: true, itemId: "vit_aaaaaaaaaaaa" };
      if (cap === "engine.accounts.list")
        return { accounts: [{ ref: "#Dana", driver: "claude_code", kind: "subscription", status: "ok" }] };
      if (cap === "agents.status") return { status: "awake" };
      if (cap === "threads.get") return { thread: THREADS[0] };
      return {};
    },
  };
  hostSeams.setEngineHost(host);
  t.after(() => {
    hostSeams.setEngineHost(null);
    bindEngine(null);
  });
  const engine = (await ensureRuntime(b.ctx))!;
  return {
    p,
    engine,
    claim,
    /** The server's own round, `ms` later. */
    async round(ms: number): Promise<number> {
      now += ms;
      b.clock.t = now;
      await periodic["engine.runtime"].run(b.ctx);
      await engine.idle(THREAD);
      return p.sessions.length;
    },
    now: () => now,
  };
}

test("work that a killed server had claimed and not begun starts by itself once the claim is over", async (t) => {
  const w = await started(t, { claim: `${FAMILY}:b_dead`, queued: true });
  assert.equal(w.p.sessions.length, 0, "the claim of the dead server still stands");
  for (let i = 0; i < 6; i++) await w.round(5_000);
  assert.equal(w.p.sessions.length, 1, "it ran, once, within half a minute");
  assert.equal(await w.round(5_000), 1, "and not again");
});

test("a message that arrives while the claim of a killed server still stands is answered, not left in line", async (t) => {
  const w = await started(t, { claim: `${FAMILY}:b_dead`, queued: false });
  w.engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: [{ id: "agt_intake", mode: "lead" }] });
  w.engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "are you there" });
  await w.engine.idle(THREAD);
  assert.equal(w.p.sessions.length, 0);
  for (let i = 0; i < 6; i++) await w.round(5_000);
  assert.equal(w.p.sessions.length, 1);
});

test("a chat that another living server holds is left to it, however often this one looks", async (t) => {
  const w = await started(t, { claim: "host:spc_other:b_live", queued: true });
  for (let i = 0; i < 12; i++) {
    w.claim(w.now() + LEASE_TTL_MS); // it lives, so it renews
    assert.equal(await w.round(5_000), 0);
  }
});
