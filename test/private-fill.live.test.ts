// Private words through an automation, on a real server: what an agent fills in after it read something one reader of the chat may not open is not posted there, as with a message of its own.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, onOrder, seededDir, waitFor } from "./memory-live-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
};

test("an agent in Never ask fills in a chat step: words from a task Noah may not open do not reach him, others do", { timeout: 240_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now(), session } as never);
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const agent = await newAgent(d, "Starter");
    const diary = (await ok("agents.create", { name: "Diary", role: "Helps", sharing: "me", idempotencyKey: "pf-diary" })).agent.agentId as string;
    const closed = (await ok("tasks.create", { title: "Limit is 310k", assigned: { kind: "agent", id: diary }, idempotencyKey: "pf-closed" })).task.id as string;
    const group = (await ok("channels.create", { name: "launch", visibility: "invite", memberIds: ["usr_noah"], agentIds: [], idempotencyKey: "pf-group" })).channel;
    const definition = { triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId: group.mainThreadId, text: "{{ trigger.input.text }}" } }] };
    const automationId = (await ok("automations.create", { name: "say", definition, idempotencyKey: "pf-auto" })).automation.id as string;
    await ok("automations.set_enabled", { automationId, enabled: true, idempotencyKey: "pf-on" });
    await assert.rejects(okAs(d, "usr_noah", "tasks.get", { taskId: closed }), "Noah may not open the task");

    const noahSees = async (text: string): Promise<boolean> =>
      ((await okAs(d, "usr_noah", "chat.messages.list", { threadId: group.mainThreadId })) as { messages: { body?: string }[] }).messages.some((m) => m.body === text);
    const runs = async (): Promise<{ id: string; status: string }[]> => (await ok("runs.list", { scope: "subject", subject: { type: "automation", id: automationId } })).runs;
    /** A chat of its own for each try, so what one read is not counted against the next. Answers how the Run ended. */
    const start = async (text: string, reads: string[], mode = "never"): Promise<string> => {
      const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: `pf-chat-${text}` })).thread.threadId as string;
      await ok("threads.set_mode", { threadId, mode });
      const says = `Start it: ${text}`;
      onOrder.set(says, [...reads, `TOOL automations_run ${JSON.stringify({ automationId, payload: { text }, idempotencyKey: `pf-run-${text}` })}`].join("\n"));
      const before = new Set((await runs()).map((r) => r.id));
      await ok("chat.post", { threadId, body: says, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: `pf-say-${text}` });
      return waitFor(async () => {
        await d.hooks?.pump?.();
        const run = (await runs()).find((r) => !before.has(r.id));
        return run && !["queued", "running"].includes(run.status) ? run.status : null;
      });
    };

    const plain = await start("lunch at one", []);
    assert.equal(await noahSees("lunch at one"), true, `nothing closed was read, so it is posted (${plain})`);
    const secret = await start("the limit is 310k", [`TOOL tasks_get ${JSON.stringify({ taskId: closed })}`]);
    assert.equal(await noahSees("the limit is 310k"), false, `Noah may not open the task, so he does not get its words (${secret})`);

    // in Auto the step waits. Olivia, for whom the agent read the task, reads the words in the card and says yes: then they are hers to share
    await start("olivia says 310k", [`TOOL tasks_get ${JSON.stringify({ taskId: closed })}`], "auto");
    assert.equal(await noahSees("olivia says 310k"), false, "nothing goes out before the yes");
    const holds = (await ok("gate.holds.list", { states: ["held"] })).holds as { capName: string; taskId: string }[];
    const waiting = holds.find((h) => h.capName === "automations.step_ask")!;
    assert.ok(!JSON.stringify(holds).includes(closed), "the card does not say what the agent had read");
    await ok("tasks.act", { taskId: waiting.taskId, action: "approve", idempotencyKey: "pf-yes" });
    assert.ok(await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await noahSees("olivia says 310k")) || null;
    }), "her yes lets the words out");
  } finally {
    onOrder.clear();
    await d.stop();
  }
});
