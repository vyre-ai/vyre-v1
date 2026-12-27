// Now and Edit pressed right after sending: the chat has the message, the engine hears of it a moment later (message-arrival.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { createBridge } from "../handlers/bridge.ts";
import { dropQueued, interrupt } from "../handlers/control.ts";
import { messageArrival } from "../message-arrival.ts";
import { codeOf, harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { gate, until } from "../../../agent/src/turn-engine/harness.ts";
import type { EngineCtx } from "../projections.ts";

const T = "thr_estate";
const M = "msg_second";
const DANA = { kind: "person" as const, id: "usr_dana" };

async function setup(body = "use the new plan") {
  const h = harness();
  const hold = gate();
  const asked = gate();
  const message = { messageId: M, threadId: T, threadSeq: 2, author: DANA, body, blocks: [], mentions: [], depth: 0 };
  const ctx: EngineCtx = {
    ...h.ctx,
    async call(cap: string, input: unknown) {
      if (cap === "threads.get")
        return { thread: { threadId: T, kind: "chat", starter: DANA.id, agents: [{ agentId: "agt_intake", mode: "lead" }] } };
      if (cap === "chat.message.get") {
        if ((input as { messageId: string }).messageId !== M) throw new Error("no such message");
        asked.open();
        return { message };
      }
      if (cap === "chat.messages.list") return { messages: [], hasMore: false };
      if (cap === "chat.talk") return {};
      return h.ctx.call(cap, input);
    },
  };
  let first = true;
  const p = scriptedProvider({
    script: [{ type: "text", text: "Done." }, { type: "done" }],
    beforeEvent: async (i) => {
      if (i === 0 && first) {
        first = false;
        await hold.wait;
      }
    },
  });
  const bridge = createBridge({ postAs: async () => {} });
  const engine = h.runtime({ openSession: p.openSession, schedule: () => () => {} });
  bridge.attach(engine);
  engine.openThread({ id: T, kind: "chat", starter: DANA.id, agents: [{ id: "agt_intake", mode: "lead" }] });
  engine.receive({ threadId: T, author: DANA, body: "draft the letter" });
  await until(() => engine.turns(T).some((t) => t.state === "running"));
  const deliver = (extra: Record<string, unknown> = {}) =>
    bridge.onEvent(ctx, {
      name: "message.received",
      payload: { messageId: M, threadId: T, author: DANA, mentions: [], depth: 0, ...extra },
    });
  return { ctx, engine, hold, asked, deliver, p };
}

test("Now pressed before the engine heard of the message stops the turn and sends it", async () => {
  const s = await setup();
  const press = interrupt(s.ctx, { threadId: T, messageId: M });
  await Promise.race([s.asked.wait, press]);
  await s.deliver();
  assert.deepEqual(await press, { queued: true });
  s.hold.open();
  await s.engine.idle(T);
  assert.equal(s.engine.turns(T)[0]?.state, "cancelled");
  assert.equal(s.p.sessions.flatMap((x) => x.inputs).filter((i) => i.trigger?.body === "use the new plan").length, 1);
});

test("Edit pressed before the engine heard of the message takes it out, and no agent reads it", async () => {
  const s = await setup();
  const press = dropQueued(s.ctx, { threadId: T, messageId: M });
  await Promise.race([s.asked.wait, press]);
  await s.deliver();
  assert.deepEqual(await press, { dropped: true });
  s.hold.open();
  await s.engine.idle(T);
  assert.equal(s.p.sessions.flatMap((x) => x.inputs).filter((i) => i.trigger?.body === "use the new plan").length, 0);
});

test("a message no agent will get ends the wait when the bridge is through with it", async () => {
  const s = await setup();
  const press = interrupt(s.ctx, { threadId: T, messageId: M });
  const refused = assert.rejects(press, (e) => codeOf(e) === "validation.not_found");
  await s.asked.wait;
  await s.deliver({ copy: true });
  await refused;
  s.hold.open();
  await s.engine.idle(T);
});

test("a message that never comes ends the wait at its limit, and one the chat does not have is not waited for", async () => {
  const s = await setup();
  await messageArrival(s.ctx, T, M, 1);
  await messageArrival(s.ctx, T, "msg_nothere", 60_000);
  s.hold.open();
  await s.engine.idle(T);
});
