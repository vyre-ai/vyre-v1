// A yes to carried words ends a day after it was given. A yes to something else in between does not make it young again.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { carry, fresh, qs, turn, world } from "./carried-words-kit.ts";
import type { Call, World } from "./carried-words-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const HOUR = 60 * 60 * 1000;

async function closedChannel(w: World, name: string): Promise<Call> {
  const c = (await ok(w.d, w.owner.token, "channels.create", { name, visibility: "invite", memberIds: [], agentIds: [w.agent] })) as unknown as { channel: { mainThreadId: string } };
  await ok(w.d, w.owner.token, "threads.set_mode" as never, { threadId: c.channel.mainThreadId, mode: "never" } as never);
  await ok(w.d, w.owner.token, "chat.post", { threadId: c.channel.mainThreadId, body: `${name} words` });
  return ["chat_messages_list", { threadId: c.channel.mainThreadId }];
}

test("a yes given 46 hours ago is asked for again, although something else was allowed at hour 23", { timeout: 400_000 }, () =>
  world(async (w) => {
    const real = Date.now.bind(Date);
    let later = 0;
    Date.now = () => real() + later;
    try {
      const one = await closedChannel(w, "one"), two = await closedChannel(w, "two");
      const sent = async (words: string): Promise<boolean> => JSON.stringify((await as(w.d, w.noah.token)("threads.list", {})).data).includes(words);
      const approve = async (words: string): Promise<void> => {
        const [q] = await qs(w);
        assert.ok(q, "a question");
        await ok(w.d, w.owner.token, "tasks.act", { taskId: q.id, action: "approve", idempotencyKey: `age-${words}` });
        await pumped(w.d, "the approved words to arrive", async () => ((await sent(words)) ? true : null));
      };
      const t = await fresh(w);
      assert.equal(await turn(w, t, one, carry(w, "first carried")), "HELD");
      await approve("first carried");
      later = 23 * HOUR;
      assert.equal(await turn(w, t, two, carry(w, "second carried")), "HELD", "something new is asked about");
      await approve("second carried");
      later = 46 * HOUR;
      assert.equal(await turn(w, t, one, carry(w, "third carried")), "HELD", "the first yes is two days old");
      assert.equal(await sent("third carried"), false, "nothing went before the yes");
    } finally { Date.now = real; }
  }));
