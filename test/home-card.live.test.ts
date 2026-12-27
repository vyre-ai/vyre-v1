// A card that waits for a yes in the chat is never answered by a "Yes" typed on Home, because Home does not show it. Its button still works, and so does a yes typed in the chat itself.
// A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import { as, join } from "./support/people.ts";

const HEARD = "I heard a yes.";

const NAMES = {
  home: "a yes on Home leaves the older card waiting, and its button still sends it",
  "home, same talk": "so does a yes on Home that carries on the talk the card is in",
  chat: "a yes in the chat presses the card above it",
};

for (const from of ["home", "home, same talk", "chat"] as const)
  test(NAMES[from], async () => {
    const left = from === "chat" ? 0 : 1;
    let noah = "";
    const d = await boot(
      seededDir(),
      scriptedModel(async function* (input, run) {
        const said = input.trigger?.body ?? "";
        if (said === "Any news?") yield* run("message_person", { to: noah, body: "The lights are on", idempotencyKey: "card-1" });
        if (said === "Yes") yield { type: "text", text: HEARD };
      }),
    );
    try {
      await connect(d);
      const mine = as(d, d.token);
      const did = async (cap: string, input: Record<string, unknown> = {}) => {
        const r = await mine(cap, input);
        assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data)}`);
        return r.data;
      };
      const { agentId } = (await did("agents.create", { name: "Juno", role: "Chief of Staff", sharing: "me" })).agent;
      await did("agents.set_chief", { agentId });
      noah = (await join(d, mine, "Member", "noah", "Noah")).id;
      const { threadId } = (await did("threads.main", { agentId })).thread;
      const held = async (): Promise<number> => (await did("gate.holds.list", { states: ["held"] })).holds.length;
      const idle = async (): Promise<true | null> =>
        (await did("engine.turns.list", { threadId, state: ["queued", "running"], limit: 1 })).turns.length === 0 || null;
      await did("chat.post", { threadId, body: "Any news?" });
      await waitFor(async () => ((await held()) === 1 && (await idle())) || null);
      // words that got no answer yet: Home carries that talk on
      if (from === "home, same talk") {
        await did("chat.post", { threadId, body: "Nice weather" });
        await waitFor(idle);
      }
      if (from !== "chat") {
        const out = await did("chat.to_assistant", { body: "Yes" });
        assert.deepEqual([out.sent, out.threadId], [true, threadId]);
      } else await did("chat.post", { threadId, body: "Yes" });
      // the press happens inside the call that posts the words, so the card has its answer by now
      assert.equal(await held(), left);
      if (from !== "chat")
        await waitFor(async () => {
          await d.hooks?.pump?.();
          const { messages } = (await did("chat.messages.list", { threadId })) as { messages: { body?: string }[] };
          return messages.some((m) => m.body === HEARD) || null;
        });
      assert.equal(await held(), left, "also after the agent answered");
      if (from === "home") {
        const { holds } = await did("gate.holds.list", { states: ["held"] });
        await did("tasks.act", { taskId: holds[0].taskId, action: "approve" });
        assert.equal(await held(), 0, "the button");
      }
    } finally {
      await d.stop();
    }
  });
