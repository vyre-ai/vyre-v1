// A compaction in the middle of a turn keeps the log usable for the next send: the agent's words from before the mark are in the chat as part of its reply but in the log only as
// summary, so the mark carries them (store.ts mark.said). Without them the next send would not recognise its own reply, throw the stored log away and rebuild from the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import { windowFor } from "../src/transcript/windows.ts";

test("a compaction between two steps of a turn: the next send recognises the whole reply and goes on from the stored log", async () => {
  const model = MODELS.anthropic;
  const window = windowFor(anthropic.modelName ? anthropic.modelName(model) : model, "anthropic");
  // a chat just under 80 percent of the window: the first step fits, and a tool result of about 25,000 tokens pushes the second over
  const words = "the lease and its many terms ".repeat(1000); // 7,250 tokens a message (CHARS_PER_TOKEN 4) and a few for the name
  // each part answered, so each is a user message of its own and the compaction has places to cut
  const history = Array.from({ length: Math.floor((window * 0.8 - 10_000) / 7_265) }, (_, i) => [
    msg(2 * i + 1, "dana", `Part ${i}: ${words}`),
    msg(2 * i + 2, "intake", "Read.", "agent"),
  ]).flat();
  const ask = msg(history.length + 1, "dana", "Read the whole file.");
  const LOOK: FakeStep = { text: ["Let me look."], calls: [{ id: "call_1", name: "files_read", input: {} }], inputTokens: 100, outputTokens: 10 };
  const DONE: FakeStep = { text: ["It is long."], inputTokens: 100, outputTokens: 4 };
  const f = fakeFetch((_r, n) => keyWire("anthropic", n === 0 ? LOOK : DONE));
  const clock = fakeClock();
  const store = createMemoryStore();
  const port = createKeyPort({ adapter: anthropic, account: { ref: "#Key" }, base: anthropic.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, spec(model));
  for await (const e of session.send(turnInput(model, [...history, ask])))
    if (e.type === "tool_wait") session.sendToolResult("call_1", { ok: true, content: "x".repeat(99_000) + " " + "y ".repeat(60_000) });
  const all = [...store.rows.values()][0]!;
  assert.ok(all.some((r) => r.kind === "mark" && r.base.length > 0), "the second step compacted");
  // the next send: the chat holds the agent's whole reply
  const next = [...history, ask, msg(ask.threadSeq + 1, "intake", "Let me look.It is long.", "agent"), msg(ask.threadSeq + 2, "dana", "Thanks.")];
  const before = f.requests.length;
  for await (const e of session.send(turnInput(model, next))) void e;
  const body = JSON.stringify(f.requests[before]?.body);
  assert.ok(body.includes("Earlier in this conversation (shortened"), "it went on from the stored, compacted log");
  assert.ok(!body.includes(`Part 0: ${words.slice(0, 400)}`), "and did not rebuild from the chat (the summary holds the first 200 characters of a message, no more)");
});
