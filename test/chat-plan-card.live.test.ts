// A plan an agent proposes in a chat is drawn with its title and steps, and Go ahead or Change it answers it, on a computer and on a phone. The chat once drew nothing but the words around it.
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

test("a waiting plan in a chat shows its title and steps, and Go ahead or Change it answers it", async () => {
  const dir = seededDir();
  let turns = 0;
  const plans = ["Send the letters", "Call the clinics"];
  const d = await boot(
    dir,
    scriptedModel(async function* (input: unknown, run: RunTool) {
      const use = makeUse(run, { calls: 0, log: [] });
      turns++;
      if (turns <= 2) {
        yield* use("plan_propose", { threadId: (input as { threadId: string }).threadId, title: plans[turns - 1], steps: [{ text: "Write it" }, { text: "Show it to you" }] });
        return;
      }
      yield { type: "text", text: "Understood." };
    }),
  );
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Planner");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "pc-start" })).data.thread.threadId as string;
    await call(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: "pc-auto" });
    await call(d, "chat.post", { threadId, body: "Go.", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "pc-post" });

    const send = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await api(d, d.token, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const computer = createLiveProvider({ call: send }, roomMaps, createTestClock());
    const phone = createLiveProvider({ call: send }, phoneMaps, createTestClock());
    const onComputer = async (): Promise<Message[]> => ((await computer.get("room.thread", { thread: threadId })) as ThreadView).messages;
    const onPhone = async (): Promise<Ask[]> => ((await phone.get("phone.thread", { id: ":" + threadId })) as { messages: { k: string; ask?: Ask }[] }).messages.flatMap((m) => (m.k === "ask" ? [m.ask!] : []));
    const waiting = (title: string): Promise<Ask[]> =>
      waitFor(
        async () => {
          const open = openAsks(await onComputer());
          return open.some((a) => a.question === title) ? open : null;
        },
        40_000,
        () => `turns ${turns}: no card for "${title}"`,
      );
    const needs = async (): Promise<number> => ((await call(d, "tasks.needs_you", {})).data.items as unknown[]).length;

    const first = await waiting("Send the letters");
    assert.equal(first.length, 1, "one card, not a plan and an Allow or Deny: " + JSON.stringify(first));
    const p1 = first[0]!;
    assert.deepEqual(p1.plan?.steps, ["Write it", "Show it to you"]);
    assert.deepEqual([p1.yes, p1.no], ["Go ahead", "Change it"]);
    assert.deepEqual((await onPhone()).filter((a) => !a.answered).map((a) => a.id), [p1.id], "the phone draws the same one card");
    await computer.act("room.plan.approve", { thread: threadId, plan: p1.plan!.id });

    const second = await waiting("Call the clinics");
    assert.equal(second.length, 1, "the approved plan is gone and only the new one waits: " + JSON.stringify(second));
    await phone.act("room.plan.reject", { thread: threadId, plan: second[0]!.plan!.id });

    await waitFor(async () => (turns >= 3 && (await onComputer()).some((m) => m.k === "m" && m.text === "Understood.") ? true : null), 40_000, () => `turns ${turns}: the agent did not hear the answers`);
    const after = await onComputer();
    assert.deepEqual(openAsks(after), [], "no card stays after its answer");
    assert.deepEqual((await onPhone()).filter((a) => !a.answered), []);
    const lines = after.flatMap((m) => (m.k === "ask" ? [`${m.question} ${m.answered === "yes" ? m.yes : m.no}`] : []));
    assert.deepEqual(lines, ["Send the letters approved", "Call the clinics sent back"]);
    // the card is taken away by a background job, a round after the answer. Three seconds: less than the scheduler's own pump (5 s), so a card that stays until that one comes along fails here.
    await waitFor(async () => ((await needs()) === 0 ? true : null), 3_000, () => "a card is left in Needs you");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
