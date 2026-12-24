// The money check stands before every model call, also for a one-off job (memory upkeep, a summary), which has no chat.
import test from "node:test";
import assert from "node:assert/strict";
import { withAgentLimit } from "../agent-limit.ts";
import type { OpenSession } from "../../../agent/src/turn-engine/types.ts";

async function ask(threadId: string, line?: string) {
  const asked: Array<Record<string, unknown>> = [];
  let sent = 0;
  const open = (async () => ({
    async *send() {
      sent++;
      yield { type: "done" };
    },
  })) as unknown as OpenSession;
  const limited = withAgentLimit(open, async (_cap, input) => {
    asked.push(input as Record<string, unknown>);
    return line === undefined ? {} : { line };
  });
  const spec = { threadId, agent: { id: "agt_intake" }, asker: "usr_dana", account: { ref: "#key", driver: "api", kind: "api_key" } };
  const session = await limited(spec as unknown as Parameters<OpenSession>[0]);
  let code: unknown;
  try {
    for await (const e of session.send({ turnId: "trn_1" } as unknown as Parameters<typeof session.send>[0])) void e;
  } catch (e) {
    code = (e as { code?: unknown }).code;
  }
  return { asked, sent, code };
}

for (const threadId of ["thr_est", "oneshot_memory"]) {
  test(`${threadId}: a used-up limit stops the model call`, async () => {
    const r = await ask(threadId, "The Space's limit is used up.");
    assert.equal(r.sent, 0);
    assert.equal(r.code, "engine.spend_limit");
  });
  test(`${threadId}: with room left the model is asked, after the check`, async () => {
    const r = await ask(threadId);
    assert.equal(r.sent, 1);
    assert.equal(r.asked.length, 1);
  });
}

test("a one-off job's own id is never handed on as a chat", async () => {
  assert.equal("threadId" in (await ask("oneshot_memory")).asked[0]!, false);
  assert.equal((await ask("thr_est")).asked[0]!.threadId, "thr_est");
});
