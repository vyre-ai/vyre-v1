// A routine that asks a question ends its run once the question is answered and the agent has finished: it did not stay "running" for ever. On a booted server with its real scheduler.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import { makeUse } from "./support/bench.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const model = (asks: number) => {
  let asked = 0;
  return scriptedModel(async function* (input: { threadId: string }, run: RunTool) {
    if (asked < asks) {
      asked++;
      const use = makeUse(run, { calls: 0, log: [] });
      yield* use("ask_question", { threadId: input.threadId, prompt: asked === 1 ? "Shall I archive the old supplier folder?" : "Should the weekly note also go to the finance team?", mode: "single", options: [{ key: "a", label: "Yes" }, { key: "b", label: "No" }] });
      return;
    }
    yield { type: "text", text: "All done." };
  });
};

type Block = { type: string; blockId?: string; id?: string; state?: string };
const openQuestion = async (d: Daemon, threadId: string, seen: Set<string>): Promise<string | null> => {
  const { messages } = (await call(d, "chat.messages.list", { threadId })).data as { messages: { blocks?: Block[] }[] };
  const b = messages.flatMap((m) => m.blocks ?? []).find((x) => x.type === "question" && !seen.has(String(x.blockId ?? x.id)));
  return b ? String(b.blockId ?? b.id) : null;
};

for (const asks of [1, 2])
  test(`a routine run that asked ${asks === 1 ? "a question" : "two questions, one after the other,"} ends as succeeded after the answers`, { timeout: 180_000 }, async () => {
    const dir = seededDir();
    const d = await boot(dir, model(asks));
    try {
      await connect(d);
      const agentId = await makeAgent(d, "Keeper");
      const saved = await call(d, "agents.routine.save", { agentId, title: "Weekly look", at: Date.now() + 3_000, prompt: "Look and ask.", idempotencyKey: "ra-1" });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      const last = async (): Promise<{ runId: string; status: string } | undefined> => {
        await (d as unknown as { hooks?: { pump?: () => Promise<void> } }).hooks?.pump?.();
        return ((await call(d, "agents.routines.list", { agentId })).data.routines[0] as { lastRun?: { runId: string; status: string } }).lastRun;
      };
      const threadId = await waitFor(
        async () => {
          await last();
          const chats = (await call(d, "threads.list", { kind: ["chat"], limit: 50 })).data.threads as { threadId: string; title?: string }[];
          return chats.find((c) => c.title === "Weekly look")?.threadId ?? null;
        },
        60_000,
        () => hostLog(d),
      );
      const seen = new Set<string>();
      for (let n = 1; n <= asks; n++) {
        const blockId = await waitFor(() => openQuestion(d, threadId, seen), 40_000, () => hostLog(d));
        seen.add(blockId);
        assert.equal((await last())?.status, "running", "it waits for the person");
        const r = await call(d, "chat.answer_block", { threadId, blockId, answer: { keys: ["a"] }, idempotencyKey: `ra-answer-${n}` });
        assert.equal(r.status, 200, JSON.stringify(r.data));
      }
      await waitFor(async () => ((await last())?.status === "succeeded" ? true : null), 40_000, () => hostLog(d));
    } finally {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
