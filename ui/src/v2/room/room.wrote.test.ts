// Each agent reply says which model wrote it and how hard it thought, from the turn recorded for that reply, never from the pick shown now.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createSampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { boot, q, settle } from "./test-boot.ts";

const NOW = 1797498000000;

test("room.wrote keeps only the model that really ran and how hard it thought", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const client: LiveClient = {
    call: (cap, input) => {
      calls.push({ cap, input });
      if (cap === "engine.turn.of_message") return Promise.resolve({ turn: { turnId: "trn_1", model: "claude-opus-5-6", effort: "high", accountRef: "acc_secret", tokens: { in: 5 } } });
      return Promise.resolve({});
    },
  };
  const data = createLiveProvider(client, maps, createTestClock(NOW));
  assert.deepEqual(await data.get("room.wrote", { thread: "th_1", messageId: "m_1" }), { model: "claude-opus-5-6", effort: "high" });
  assert.deepEqual(calls.find((c) => c.cap === "engine.turn.of_message")?.input, { threadId: "th_1", messageId: "m_1" });
});

test("an agent reply says which model wrote it, and an older reply keeps its own model after the pick changes", async () => {
  const sample = createSampleData();
  let asked = 0;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (name, i) => {
      if (name === "room.wrote") {
        asked++;
        return { model: "claude-opus-5-6", effort: "high" };
      }
      return sample.data.get(name, i);
    },
  };
  const { room } = await boot({ data });
  await settle();
  const first = q(room, "rm-model")[0] as VNode;
  assert.ok(first, "an agent reply names its model");
  assert.match(textOf(first), /Opus 5\.6/);
  assert.match(textOf(first), /High/);
  const before = textOf(first);
  const count = asked;
  assert.ok(count > 0);
  await room.act("pop", { kind: "ai" });
  await room.act("ai-open", { id: "openai" });
  await room.act("choose", { kind: "ai", id: "openai/gpt-5", account: "openai" });
  await settle();
  assert.equal(textOf(q(room, "rm-model")[0] as VNode), before, "an answer keeps the model that wrote it");
  assert.equal(asked, count, "each reply is asked once");
});

test("a reply with no recorded turn shows no model, and a failed read does not break the chat", async () => {
  const sample = createSampleData();
  let asked = 0;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (name, i) => {
      if (name === "room.wrote") {
        asked++;
        return asked % 2 ? Promise.reject(new Error("No turn is recorded for that reply.")) : null;
      }
      return sample.data.get(name, i);
    },
  };
  const { room } = await boot({ data });
  await settle();
  assert.ok(asked > 0);
  assert.equal(findAll(room.tree(), (v) => hasCls(v, "rm-model")).length, 0);
  assert.match(textOf(room.tree()), /Version 3/);
});
