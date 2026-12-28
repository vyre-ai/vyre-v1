// A message can only be forwarded to a chat you may write in. The door checks the chat the message is in, not the chat it goes to, so chat.share asks for that right itself.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./guest-channel-kit.ts";
import { api, join } from "./member-key-kit.ts";

const WORDS = "The heron plan starts on Monday";

test("someone who may read a channel but not write in it cannot put a message there by forwarding it", async () => {
  const w = await world();
  try {
    // a reader: may look at the whole company, may write in one channel only
    await w.o("access.roles.create", { name: "Reader" });
    const reader = await join(w.d, "ivy", "ivy@example.com", "Reader");
    const subject = { kind: "person", id: reader.personId };
    await w.o("access.share", { resource: { type: "space", id: w.d.space }, subject, level: "view" });
    await w.o("access.share", { resource: { type: "channel", id: w.pub.channelId }, subject, level: "use" });
    let n = 0;
    const call = (cap: string, input: Record<string, unknown>) => api(w.d, reader.token, cap, { idempotencyKey: `forward-${++n}`, ...input });
    const said = await w.say(w.pub, WORDS);
    const to = w.other.mainThreadId;
    const forward = () => call("chat.share", { threadId: w.pub.mainThreadId, messageId: said, toThreadId: to });
    const holds = async () => JSON.stringify(await w.o("chat.messages.list", { threadId: to })).includes(WORDS);

    assert.equal((await call("chat.messages.list", { threadId: to })).status, 200, "they may read it");
    assert.equal((await call("chat.post", { threadId: to, body: "by hand" })).status, 403, "they may not write there by hand");
    const refused = await forward();
    assert.equal(refused.status, 403, `forwarding is refused like writing: ${JSON.stringify(refused.data)}`);
    assert.equal(await holds(), false, "nothing of the message is there");

    await w.o("access.share", { resource: { type: "channel", id: w.other.channelId }, subject, level: "use" });
    const allowed = await forward();
    assert.equal(allowed.status, 200, `once they may write there it goes through: ${JSON.stringify(allowed.data)}`);
    assert.equal(await holds(), true);
  } finally {
    await w.stop();
  }
});
