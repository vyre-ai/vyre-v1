// An agent that saved a file of its own can still write a line in a channel. What it read that somebody there may not open stays out, also later, and so does a chat with a second person in it, now or before, and a channel a guest reads.
import assert from "node:assert/strict";
import test from "node:test";
import { joinGuest } from "./guest-channel-kit.ts";
import { ok, pumped } from "./support/model-space.ts";
import { key, PLAIN, REFUSED, world } from "./support/own-chat-world.ts";
import { as } from "./support/people.ts";

for (const who of ["team", "assistant"] as const)
  test(`${who}: a line in a channel goes out after a file of its own, and nobody is asked`, { timeout: 600_000 }, world(async ({ channel, bodies, chat, run, save, cards }) => {
    const room: string = (await channel("offers")).mainThreadId;
    const own = await chat();
    await save(own);
    await run(own, "chat_post", { threadId: room, body: PLAIN });
    assert.ok((await bodies(room)).includes(PLAIN), "the line stands in the channel");
    assert.equal(await cards(), 0, "nobody was asked");
  }, who));

test("what it read in a closed channel stays out, also after a file saved later", { timeout: 600_000 }, world(async ({ call, channel, bodies, chat, run, save, hand }) => {
  const room: string = (await channel("offers")).mainThreadId;
  const closed: string = (await call("channels.create", { name: "margins", visibility: "invite", memberIds: [], agentIds: [hand] })).channel.mainThreadId;
  await call("chat.post", { threadId: closed, body: "our margin is 62 percent" });
  const own = await chat();
  assert.match(await run(own, "chat_messages_list", { threadId: closed }), /62 percent/);
  assert.match(await run(own, "chat_post", { threadId: room, body: "Margin 62" }), REFUSED);
  await save(own, true);
  assert.match(await run(own, "chat_post", { threadId: room, body: "Margin 62 again" }), REFUSED);
  assert.ok(!(await bodies(room)).some((b: string) => b.includes("62")), "nothing closed stands in the channel");
}));

for (const taken of [false, true])
  test(`a second person ${taken ? "taken out of" : "in"} the chat keeps the line out`, { timeout: 600_000 }, world(async ({ d, noah, call, channel, bodies, chat, run, save }) => {
    const room: string = (await channel("offers")).mainThreadId;
    const both = await chat();
    await call("threads.members.add", { threadId: both, personId: noah.id });
    await ok(d, noah.token, "chat.post" as never, { threadId: both, body: "Between us: I leave in March", ...key() } as never);
    if (taken) await call("threads.members.remove", { threadId: both, personId: noah.id });
    await save(both, true);
    assert.match(await run(both, "chat_post", { threadId: room, body: PLAIN }), REFUSED);
    assert.ok(!(await bodies(room)).includes(PLAIN), "the line was not posted");
  }));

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

test("another chat of one's own that the agent opened stays in", { timeout: 600_000 }, world(async ({ call, channel, bodies, chat, run }) => {
  const room: string = (await channel("offers")).mainThreadId;
  const other = await chat();
  await call("chat.post", { threadId: other, body: "Between us: I leave in March" });
  const own = await chat();
  assert.match(await run(own, "chat_messages_list", { threadId: other }), /March/);
  assert.match(await run(own, "chat_post", { threadId: room, body: "Leaves in March" }), REFUSED);
  assert.ok(!(await bodies(room)).some((b: string) => b.includes("March")), "nothing of the other chat stands in the channel");
}));

test("a guest in the channel keeps the line out", { timeout: 600_000 }, world(async ({ d, call, channel, bodies, chat, run, save }) => {
  const partners = await channel("partners");
  const inv = await call("threads.invite_guest", { threadId: partners.mainThreadId, email: "gwen@example.com", level: "reply" });
  const guest = await joinGuest(d, inv.link, "gwen", "Gwen");
  await pumped(d, "the guest in the channel", async () => ((await as(d, guest.token)("channels.get", { channelId: partners.channelId })).status === 200 ? "in" : null));
  const own = await chat();
  await save(own);
  assert.match(await run(own, "chat_post", { threadId: partners.mainThreadId, body: PLAIN }), REFUSED);
  assert.ok(!(await bodies(partners.mainThreadId)).includes(PLAIN), "the line was not posted");
}));
