// A chat in a closed channel or a closed project, or one that came from there, is not a chat of one person alone, also with one person in it: its words stay in.
import assert from "node:assert/strict";
import test from "node:test";
import { PLAIN, REFUSED, world } from "./support/own-chat-world.ts";
import type { Any } from "./support/own-chat-world.ts";
import { as } from "./support/people.ts";

test("a closed channel with only its owner in it is not a chat of one's own: its words stay in, from a chat in it, a copy and a carried-on chat", { timeout: 600_000 }, world(async ({ call, channel, bodies, run, save, cards, hand }) => {
  const room: string = (await channel("offers")).mainThreadId;
  const shut = (await call("channels.create", { name: "margins", visibility: "invite", memberIds: [], agentIds: [hand] })).channel;
  const main: string = shut.mainThreadId;
  await call("chat.post", { threadId: main, body: "our margin is 62 percent" });
  const last: string = ((await call("chat.messages.list", { threadId: main })).messages as Any[]).find((m) => String(m.body).includes("62 percent")).messageId;
  const from: [string, string][] = [
    ["the channel", main],
    ["a copy", (await call("chat.fork", { threadId: main })).thread.threadId],
    ["a carried-on chat", (await call("threads.continue_from", { threadId: main, messageId: last })).thread.threadId],
  ];
  for (const [what, thread] of from) {
    assert.match(await run(thread, "chat_post", { threadId: room, body: `Margin 62 from ${what}` }, thread === main), REFUSED, what);
    await save(thread, true, thread === main);
    assert.match(await run(thread, "chat_post", { threadId: room, body: `Margin 62 again from ${what}` }, thread === main), REFUSED, `${what}, after a file`);
  }
  assert.ok(!(await bodies(room)).some((b: string) => b.includes("62")), "nothing closed stands in the open channel");
}));

for (const closed of [true, false])
  test(`a chat alone in ${closed ? "a closed project keeps its words in, also from a copy, a carried-on chat and the chat taken out of it" : "a project everybody sees still sends a line out"}`, { timeout: 600_000 }, world(async ({ d, noah, call, channel, bodies, run, hand }) => {
    const room: string = (await channel("offers")).mainThreadId;
    const { projectId, recordId } = await call("projects.create", { title: "Quiet", type: "project" });
    await call("access.share", { resource: { type: "project", id: projectId }, subject: { kind: "agent", id: hand }, level: "manage" });
    if (closed) await call("access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
    assert.equal((await as(d, noah.token)("projects.get", { projectId })).status, closed ? 404 : 200, "can Noah open the project");
    const home: string = (await call("threads.start", { kind: "chat", agentIds: [hand], projectId, reach: "project" })).thread.threadId;
    if (!closed) {
      await run(home, "chat_post", { threadId: room, body: PLAIN }, true);
      return assert.ok((await bodies(room)).includes(PLAIN), "the line stands in the channel");
    }
    const { messageId } = (await call("chat.post", { threadId: home, body: "our margin is 62 percent" })).message;
    const from: [string, string][] = [
      ["the project chat", home],
      ["a copy", (await call("chat.fork", { threadId: home })).thread.threadId],
      ["a carried-on chat", (await call("threads.continue_from", { threadId: home, messageId })).thread.threadId],
    ];
    for (const [what, thread] of from) assert.match(await run(thread, "chat_post", { threadId: room, body: `Margin 62 from ${what}` }, true), REFUSED, what);
    await call("threads.move", { threadId: home, projectId: null });
    assert.match(await run(home, "chat_post", { threadId: room, body: "Margin 62 from the chat taken out" }, true), REFUSED, "the chat taken out of the project");
    assert.ok(!(await bodies(room)).some((b: string) => b.includes("62")), "nothing closed stands in the open channel");
  }));
