// What a person types on Home is their own order, exactly like the same words typed in the chat: the message goes out and no card asks for it again. But Home does not show the older talk, so a plain yes
// there says yes to nothing that was offered in it. An order from Home is done in its own thread. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import { as, join } from "./support/people.ts";

const ORDER = "Message Noah that the lights are on";
const OFFER = "I can message Noah that the lights are on. It waits for your yes.";
const SENT = "Noah has it.";
const ASKED = "a card asks for it";

const cases = [
  { name: "an order typed in the chat goes out", from: "chat", says: ORDER, end: SENT },
  { name: "the same order typed on Home goes out", from: "home", says: ORDER, end: SENT },
  { name: "a plain yes in the chat answers the offer above it", offered: true, from: "chat", says: "Yes", end: SENT },
  { name: "a plain yes on Home answers no offer of the older talk", offered: true, from: "home", says: "Yes", end: ASKED },
];

for (const c of cases)
  test(c.name, async () => {
    let noah = "";
    const d = await boot(
      seededDir(),
      scriptedModel(async function* (input, run) {
        const said = input.trigger?.body ?? "";
        if (said === "Any news?") yield { type: "text", text: OFFER };
        if (said !== c.says) return;
        const r = yield* run("message_person", { to: noah, body: "The lights are on", idempotencyKey: "typed-1" });
        yield { type: "text", text: r.ok ? SENT : "It waits." };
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
      const says = async (words: string): Promise<true | null> => {
        await d.hooks?.pump?.();
        const jobs = (await did("threads.list", { parentThreadId: threadId })).threads as { threadId: string }[];
        const places = c.from === "home" && words === SENT ? jobs.map((t) => t.threadId) : [threadId];
        const read = await Promise.all(places.map((id) => did("chat.messages.list", { threadId: id })));
        return read.some((x) => (x.messages as { body?: string }[]).some((m) => m.body === words)) || null;
      };
      if (c.offered) {
        await did("chat.post", { threadId, body: "Any news?" });
        await waitFor(() => says(OFFER));
        await waitFor(async () => ((await did("engine.turns.list", { threadId, state: ["queued", "running"], limit: 1 })).turns.length === 0 ? true : null));
      }
      if (c.from === "home") {
        const out = await did("chat.to_assistant", { body: c.says });
        assert.deepEqual([out.sent, out.threadId], [true, threadId]);
      } else await did("chat.post", { threadId, body: c.says });
      const end = await waitFor(async () => {
        if (await says(SENT)) return SENT;
        return (await did("gate.holds.list", { states: ["held"] })).holds.length > 0 ? ASKED : null;
      });
      assert.equal(end, c.end);
    } finally {
      await d.stop();
    }
  });
