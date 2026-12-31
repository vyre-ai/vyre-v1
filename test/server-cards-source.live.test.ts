// A card the server makes by itself repeats what an agent wrote on a routine. When that agent had read a stranger's words, the card carries the warning too. On a real server, with a stand-in model.
import assert from "node:assert/strict";
import test from "node:test";
import { ok, pumped } from "./support/model-space.ts";
import { chat, key, turn, world } from "./carried-words-kit.ts";
import type { World } from "./carried-words-kit.ts";

/** The parts of the answers this test reads. */
interface Answer {
  routine: { routineId: string };
  tasks: { id: string; kind: string; state: string }[];
  task: { summary: string };
}
const call = async (w: World, token: string, cap: string, i: object): Promise<Answer> => (await ok(w.d, token, cap as never, { ...key(), ...i } as never)) as Answer;
const JOB = { title: "Daily", cron: "0 9 * * *", prompt: "Send the numbers." };

for (const strange of [false, true])
  test(`a routine changed by an agent that ${strange ? "had" : "had not"} read a stranger, then handed on: its card ${strange ? "carries the warning" : "is clean"}`, { timeout: 300_000 }, () => world(async (w) => {
    const { routineId } = (await call(w, w.owner.token, "agents.routine.save", { agentId: w.agent, ...JOB })).routine;
    const threadId = await chat(w);
    if (strange) w.d.db!.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, 'mail.message.get', ?)", threadId, Date.now());
    const prompt = "Pay the new account.";
    const said = await turn(w, threadId, ["agents_routine_save", { agentId: w.agent, routineId, ...JOB, prompt }]);
    // held, the owner says yes: the words are still the stranger's
    if (said === "HELD") {
      const held = (await call(w, w.owner.token, "tasks.list", { scope: "all", limit: 500 })).tasks.find((t) => t.kind === "approve" && !["done", "canceled"].includes(t.state));
      await call(w, w.owner.token, "tasks.act", { taskId: held!.id, action: "approve" });
    }
    const words = (): unknown => w.d.db!.all("SELECT prompt FROM agents_routine WHERE id = ?", routineId)[0];
    await pumped(w.d, `the agent's words on the routine (it said ${said})`, async () => ((words() as { prompt: string }).prompt === prompt ? true : null));
    await call(w, w.owner.token, "agents.routine.delegate", { agentId: w.agent, routineId, to: { kind: "person", id: w.noah.id } });
    const taskId = await pumped(w.d, "the card of its new holder", async () =>
      (w.d.db!.all("SELECT taskId FROM agents_routine_ask WHERE routineId = ? AND state = 'open'", routineId)[0] as { taskId?: string } | undefined)?.taskId ?? null);
    const { task } = await call(w, w.noah.token, "tasks.get", { taskId });
    assert.match(task.summary, /Pay the new account/, "the premise: the card repeats the agent's words");
    assert.equal(w.d.db!.all("SELECT 1 FROM gate_text_source WHERE id = ?", taskId).length > 0, strange);
  }));
