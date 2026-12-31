// A chat copied or carried on from one that read closed words keeps them in. Split from own-chat-post.live.test.ts so each file fits the time limit.
import assert from "node:assert/strict";
import test from "node:test";
import { ok } from "./support/model-space.ts";
import { key, PLAIN, REFUSED, world } from "./support/own-chat-world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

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

for (const how of ["copied", "carried on"] as const)
  test(`a chat ${how} from one's own with nothing closed in it is as free as that chat`, { timeout: 600_000 }, world(async ({ call, channel, bodies, chat, run, save, cards }) => {
    const room: string = (await channel("offers")).mainThreadId;
    const own = await chat();
    await save(own);
    const last = ((await call("chat.messages.list", { threadId: own })).messages as Any[]).find((m) => String(m.body).includes("fil_"));
    const next: string = (how === "copied" ? await call("chat.fork", { threadId: own }) : await call("threads.continue_from", { threadId: own, messageId: last.messageId })).thread.threadId;
    await save(next);
    await run(next, "chat_post", { threadId: room, body: PLAIN });
    assert.ok((await bodies(room)).includes(PLAIN), "the line stands in the channel");
    assert.equal(await cards(), 0, "nobody was asked");
  }));
