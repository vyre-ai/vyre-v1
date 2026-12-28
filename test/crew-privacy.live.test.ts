// Two people in one chat: which AI account a helper runs on, and what it cost, is for the person it works for. Everybody else sees the helper, its state and its model.
import test from "node:test";
import assert from "node:assert/strict";
import type { DriverEvent, OpenSession } from "../agent/src/turn-engine/types.ts";
import { boot, seededDir, waitFor } from "./memory-live-kit.ts";
import { api, connectClaude, join } from "./member-key-kit.ts";

interface CrewMember {
  accountLabel?: string;
  costMicros: number;
  model?: string;
}
interface CrewStatus {
  members: CrewMember[];
  totals: { costMicros: number };
}

test("the account a helper runs on and what it cost are shown to the person it works for, and to nobody else in the chat", { timeout: 180_000 }, async () => {
  const model: OpenSession = async () => ({
    warm: true,
    async *send(): AsyncGenerator<DriverEvent> {
      yield { type: "text", text: "Found." };
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {},
    async close() {},
  });
  const d = await boot(seededDir(), model);
  let k = 0;
  const ok = async <T>(t: string, cap: string, i: Record<string, unknown>): Promise<T> => {
    const r = await api(d, t, cap, { idempotencyKey: `cp-${++k}`, ...i });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 300)}`);
    return r.data as T;
  };
  try {
    const alice = await join(d, "alice");
    const bob = await join(d, "bob");
    const ref = await connectClaude(d, alice.token, "HERPLAN alice@private.example");
    const agentId = (await ok<{ agent: { agentId: string } }>(d.token, "agents.create", { name: "Probe", role: "You help." })).agent.agentId;
    const threadId = (await ok<{ thread: { threadId: string } }>(alice.token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    await ok<unknown>(alice.token, "threads.members.add", { threadId, personId: bob.personId });
    const catalog = await ok<{ accounts: Array<{ ref: string; models: Array<{ available: boolean; model: string }> }> }>(alice.token, "engine.helper_models", { threadId, agentId });
    const picked = catalog.accounts.find((a) => a.ref === ref)!.models.find((x) => x.available)!.model;
    const helper = (await ok<{ helper: { threadId: string } }>(alice.token, "chat.helper.start", { threadId, title: "Read it", instruction: "read it", agentId, account: ref, model: picked })).helper.threadId;
    await waitFor(async () => {
      await d.hooks?.pump?.();
      const { helpers } = await ok<{ helpers: Array<{ state: string }> }>(alice.token, "engine.helpers.status", { threadId });
      return helpers.length === 1 && helpers[0].state !== "working" ? true : null;
    }, 90_000);
    d.db!.run("UPDATE engine_turns SET cost_micros = 4200 WHERE thread_id = ?", helper);

    const reads: Array<[string, Record<string, unknown>]> = [
      ["engine.crew.status", { threadId }],
      ["engine.helpers.status", { threadId }],
      ["chat.helpers.list", { threadId }],
      ["chat.messages.list", { threadId, limit: 100 }],
    ];
    for (const [cap, input] of reads) {
      const said = JSON.stringify(await ok<unknown>(bob.token, cap, input));
      assert.match(said, new RegExp(helper), `${cap} shows Bob that the helper is there`);
      assert.doesNotMatch(said, /HERPLAN|private.example|private_example/, `${cap} names Alice's account to Bob`);
      assert.doesNotMatch(said, /4200/, `${cap} tells Bob what Alice's helper cost`);
    }
    const hers = (await ok<CrewStatus>(alice.token, "engine.crew.status", { threadId })).members[0]!;
    assert.match(hers.accountLabel ?? "", /HERPLAN/);
    assert.equal(hers.costMicros, 4200);
    const his = await ok<CrewStatus>(bob.token, "engine.crew.status", { threadId });
    assert.equal(his.members[0]!.costMicros, 0);
    assert.equal(his.totals.costMicros, 0);
    assert.equal(his.members[0]!.model, hers.model, "the model is no secret");
  } finally {
    await d.stop();
  }
});
