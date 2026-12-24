// A chat copied or carried on from another remembers what was read there; one with nothing closed behind it still sends a plain line.
import assert from "node:assert/strict";
import test from "node:test";
import { PLAIN, REFUSED, world } from "./support/own-chat-world.ts";
import type { Any } from "./support/own-chat-world.ts";

for (const how of ["copied", "carried on"] as const)
  test(`a chat ${how} from one that read a closed channel keeps the words in, at once and after a file`, { timeout: 600_000 }, world(async ({ call, channel, bodies, chat, run, save, hand }) => {
    const room: string = (await channel("offers")).mainThreadId;
    const closed: string = (await call("channels.create", { name: "margins", visibility: "invite", memberIds: [], agentIds: [hand] })).channel.mainThreadId;
    await call("chat.post", { threadId: closed, body: "our margin is 62 percent" });
    const own = await chat();
    assert.match(await run(own, "chat_messages_list", { threadId: closed }), /62 percent/);
    const last = ((await call("chat.messages.list", { threadId: own })).messages as Any[]).find((m) => String(m.body).includes("62 percent"));
    const next: string = (how === "copied" ? await call("chat.fork", { threadId: own }) : await call("threads.continue_from", { threadId: own, messageId: last.messageId })).thread.threadId;
    assert.match(await run(next, "chat_post", { threadId: room, body: "Margin 62" }), REFUSED);
    await save(next, true);
    assert.match(await run(next, "chat_post", { threadId: room, body: "Margin 62 again" }), REFUSED);
    assert.ok(!(await bodies(room)).some((b: string) => b.includes("62")), "nothing closed stands in the channel");
  }));

// known and too strict (2.0.1): once a file was saved in the first chat, saving in the copy asks, and a line in a channel is refused
test("a plain line still goes out from a copy of a chat of one's own with nothing closed in it", { timeout: 600_000 }, world(async ({ call, channel, bodies, chat, run, cards }) => {
  const room: string = (await channel("offers")).mainThreadId;
  const own = await chat();
  await run(own, "tasks_list", {});
  const copy: string = (await call("chat.fork", { threadId: own })).thread.threadId;
  await run(copy, "chat_post", { threadId: room, body: PLAIN });
  assert.ok((await bodies(room)).includes(PLAIN), "the line stands in the channel");
  assert.equal(await cards(), 0, "nobody was asked");
}));
