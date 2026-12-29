// An agent's question in a chat is drawn with its choices and a press answers it, on a computer and on a phone. What the screens draw and send goes to a real server: the chat once drew the waiting
// question as an Allow or Deny, and Allow was refused.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import { makeUse } from "./support/bench.ts";
import { api } from "./member-key-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps as roomMaps } from "../ui/src/v2/room/live.ts";
import { maps as phoneMaps } from "../ui/src/v2/phone/live.ts";
import { openAsks } from "../ui/src/v2/room/model.ts";
import type { Message, ThreadView } from "../ui/src/v2/room/queries.ts";

type Ask = Extract<Message, { k: "ask" }>;

test("a question in a chat shows its choices, and a press answers it and the agent goes on", async () => {
  const dir = seededDir();
  let turns = 0;
  const choices = [
    [{ key: "dent", label: "Dentists" }, { key: "law", label: "Law firms" }],
    [{ key: "go", label: "Start now" }, { key: "no", label: "Wait" }],
  ];
  const d = await boot(
    dir,
    scriptedModel(async function* (input: unknown, run: RunTool) {
      const use = makeUse(run, { calls: 0, log: [] });
      turns++;
      if (turns <= 2) {
        yield* use("ask_question", { threadId: (input as { threadId: string }).threadId, prompt: turns === 1 ? "Who first?" : "Start?", mode: "single", options: choices[turns - 1] });
        return;
      }
      yield { type: "text", text: "On it." };
    }),
  );
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Asker");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "qc-start" })).data.thread.threadId as string;
    await call(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: "qc-auto" });
    await call(d, "chat.post", { threadId, body: "Go.", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "qc-post" });

    const send = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await api(d, d.token, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const computer = createLiveProvider({ call: send }, roomMaps, createTestClock());
    const phone = createLiveProvider({ call: send }, phoneMaps, createTestClock());
    const onComputer = async (): Promise<Message[]> => ((await computer.get("room.thread", { thread: threadId })) as ThreadView).messages;
    const onPhone = async (): Promise<Ask[]> => ((await phone.get("phone.thread", { id: ":" + threadId })) as { messages: { k: string; ask?: Ask }[] }).messages.flatMap((m) => (m.k === "ask" ? [m.ask!] : []));
    /** the card waiting for the person, once the turn has parked on it (the approval it used to draw comes with the park) */
    const waiting = (prompt: string): Promise<Ask[]> =>
      waitFor(
        async () => {
          const raw = (await call(d, "chat.messages.list", { threadId })).data.messages as { blocks?: { type: string }[] }[];
          if (!raw.some((m) => m.blocks?.some((b) => b.type === "turn_status"))) return null;
          const open = openAsks(await onComputer());
          return open.some((a) => a.question === prompt) ? open : null;
        },
        40_000,
        () => `turns ${turns}: no card for "${prompt}"`,
      );

    const first = await waiting("Who first?");
    assert.equal(first.length, 1, "one card, not a question and an Allow or Deny: " + JSON.stringify(first));
    const q1 = first[0]!;
    assert.deepEqual(q1.q?.options, choices[0]);
    assert.equal(q1.task, undefined);
    assert.deepEqual((await onPhone()).filter((a) => !a.answered).map((a) => a.id), [q1.id], "the phone draws the same one card");
    await computer.act("room.answer.question", { thread: threadId, block: q1.q!.block, keys: ["dent"] });

    const second = await waiting("Start?");
    assert.equal(second.length, 1, "the answered question is gone and only the new one waits: " + JSON.stringify(second));
    await phone.act("room.answer.question", { thread: threadId, block: second[0]!.q!.block, keys: ["go"] });

    await waitFor(
      async () => ((await onComputer()).some((m) => m.k === "m" && m.text === "On it.") ? true : null),
      40_000,
      () => `turns ${turns}: the agent did not go on after the second answer`,
    );
    const after = await onComputer();
    assert.deepEqual(openAsks(after), [], "no card stays after its answer");
    assert.deepEqual((await onPhone()).filter((a) => !a.answered), []);
    const said = after.flatMap((m) => (m.k === "m" ? [m.text] : []));
    assert.ok(!said.some((t) => t.startsWith("Answered:")), "the message that carries an answer to the agent is not drawn: " + JSON.stringify(said));
    const answered = after.flatMap((m) => (m.k === "ask" ? [JSON.stringify(m)] : []));
    const facts = after.filter((m) => m.k !== "m" && m.k !== "ask").map((m) => JSON.stringify(m));
    assert.ok([...answered, ...facts].some((t) => t.includes("Dentists")), "the line where it was asked says the answer: " + JSON.stringify(after));
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
