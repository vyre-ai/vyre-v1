// The review queue is part of the chats it samples: whoever cannot open a private chat does not learn of it from the queue, and cannot mark its turns, also not as an admin.
import assert from "node:assert/strict";
import test from "node:test";
import { asServer, codeOf, harness } from "../fixtures/harness.ts";
import { extraHandlers as H } from "../handlers/extra/index.ts";
import type { EngineCtx } from "../projections.ts";

test("the review list shows, and lets mark, only the turns of chats the caller is in", async () => {
  const h = harness({ threads: [{ threadId: "thr_open", agents: [] }, { threadId: "thr_private", agents: [] }] });
  const ctx: EngineCtx = { ...h.ctx, call: async (cap, input) => (cap === "settings.get" ? { row: { value: { percent: 100, labels: [] } } } : h.ctx.call(cap, input)) };
  for (const threadId of ["thr_open", "thr_private"]) {
    H["engine.turn.enqueue"](asServer(ctx), { threadId, agentId: "agt_intake", kind: "message", messageId: `msg_${threadId}`, from: "usr_dana" });
    const { turn } = H["engine.turn.start"](asServer(ctx), { threadId, agentId: "agt_intake", qseq: 1, placement: "host", engine: "anthropic", model: "claude-sonnet-5-5" });
    h.advance(1000);
    await H["engine.turn.finish"](asServer(ctx), { turnId: turn.turnId, outcome: "completed" });
  }
  const all = await H["engine.review.list"](ctx, {});
  assert.equal(all.items.length, 2);
  const hidden = all.items.find((i) => i.threadId === "thr_private");
  assert.ok(hidden);

  // the same caller, after the chat stopped being theirs: it answers as the chat does
  const outside: EngineCtx = {
    ...ctx,
    call: async (cap, input) => {
      if (cap === "threads.get" && (input as { threadId: string }).threadId === "thr_private")
        throw Object.assign(new Error("no such thread"), { error: { code: "validation.not_found" } });
      return ctx.call(cap, input);
    },
  };
  const seen = await H["engine.review.list"](outside, { limit: 1 });
  assert.deepEqual(seen.items.map((i) => i.threadId), ["thr_open"]);
  assert.equal(seen.total, 1);
  assert.equal(seen.next, undefined);
  for (const verdict of ["ok", "flagged"] as const)
    await assert.rejects(
      async () => H["engine.review.mark"](outside, { turnId: hidden.turnId, verdict }),
      (e) => codeOf(e) === "validation.not_found",
    );
  assert.equal(h.rows("SELECT state FROM engine_review WHERE turn_id = ?", hidden.turnId)[0]?.["state"], "waiting");
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM engine_incidents")[0]?.["n"], 0);
});
