// On a real server: an agent that asks for the same message twice leaves one card, and one press sends it once.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, connect, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import { as, join } from "./support/people.ts";

test("the same message asked twice is one card, and one press sends it once", async () => {
  let noah = "";
  const d = await boot(
    seededDir(),
    scriptedModel(async function* (input, run) {
      const said = input.trigger?.body ?? "";
      if (said === "Any news?" || said === "Nice weather")
        yield* run("message_person", { to: noah, body: "The lights are on", idempotencyKey: said });
      yield { type: "text", text: "I asked." };
    }),
  );
  try {
    await connect(d);
    const mine = as(d, d.token);
    const did = async <T>(cap: string, input: object): Promise<T> => {
      const r = await mine(cap, input as never);
      assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
      return r.data as T;
    };
    const { agentId } = (
      await did<{ agent: { agentId: string } }>("agents.create", {
        name: "Juno",
        role: "Chief of Staff",
        sharing: "me",
      })
    ).agent;
    noah = (await join(d, mine, "Member", "noah", "Noah")).id;
    const { threadId } = (await did<{ thread: { threadId: string } }>("threads.main", { agentId })).thread;
    const held = async (): Promise<{ taskId: string }[]> =>
      (await did<{ holds: { taskId: string }[] }>("gate.holds.list", { states: ["held"] })).holds;
    const said = async (body: string): Promise<void> => {
      await did("chat.post", { threadId, body });
      await waitFor(async () => {
        await d.hooks?.pump?.();
        const { turns } = await did<{ turns: unknown[] }>("engine.turns.list", {
          threadId,
          state: ["queued", "running"],
          limit: 5,
        });
        return turns.length === 0 || null;
      });
    };
    await said("Any news?");
    const [first] = await held();
    assert.ok(first, "the message waits for a yes");
    await said("Nice weather");
    assert.deepEqual(
      (await held()).map((h) => h.taskId),
      [first.taskId],
      "asked again: still the one card",
    );
    await did("tasks.act", { taskId: first.taskId, action: "approve", idempotencyKey: "yes" });
    await waitFor(async () => (d.db!.all("SELECT id FROM chat_agent_dm") as unknown[]).length > 0 || null);
    assert.equal((await held()).length, 0);
    assert.equal((d.db!.all("SELECT id FROM chat_agent_dm") as unknown[]).length, 1);
  } finally {
    await d.stop();
  }
});
