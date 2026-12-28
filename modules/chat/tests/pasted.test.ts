// A key a person pastes into a message is kept in their own Vault, and the chat holds only its name.
import test from "node:test";
import assert from "node:assert/strict";
import { INTAKE } from "../fixtures/harness.ts";
import { KEY, room } from "../fixtures/pasted-room.ts";
import { edit } from "../handlers/g24c.ts";
import { post } from "../handlers/post.ts";
import { aside } from "../handlers/aside.ts";
import { start, startSeated } from "../handlers/thread.ts";

test("a pasted key goes to the Vault and the message says its name", async () => {
  const { hn, items, threadId, all } = await room();
  const { message } = await post(hn.ctx, { threadId, body: `use ${KEY} for the site`, mentions: [], idempotencyKey: "p1" });
  assert.deepEqual(items.map((i) => i.value), [KEY]);
  assert.equal(message["body"], `use ${items[0]!.handle} for the site`);
  assert.equal(all().includes(KEY), false);
  await post(hn.ctx, { threadId, body: `again ${KEY}`, mentions: [], idempotencyKey: "p2" });
  assert.equal(items.length, 1, "the same key is kept once");
});

test("a key written in by an edit goes the same way", async () => {
  const { hn, items, threadId, all } = await room();
  const { message } = await post(hn.ctx, { threadId, body: "the key comes", mentions: [], idempotencyKey: "p1" });
  await edit(hn.ctx, { threadId, messageId: String(message["id"] ?? message["messageId"]), body: `it is ${KEY}` });
  assert.equal(items.length, 1);
  assert.equal(all().includes(KEY), false);
  assert.ok(all().includes(`it is ${items[0]!.handle}`));
});

test("a key that can not be kept is not sent, and the refusal does not repeat it", async () => {
  const { hn, threadId, all } = await room({ refuses: true });
  await assert.rejects(post(hn.ctx, { threadId, body: `use ${KEY}`, mentions: [], idempotencyKey: "p1" }), (e: unknown) => {
    const said = JSON.stringify(e) + String(e);
    return /Nothing was sent/.test(said) && !said.includes(KEY);
  });
  assert.equal(all().includes(KEY), false);
});

test("a message without a key never asks the Vault", async () => {
  const { hn, threadId } = await room();
  await post(hn.ctx, { threadId, body: "the password is easy", mentions: [], idempotencyKey: "p1" });
  assert.deepEqual(hn.callLog.filter((c) => c.cap.startsWith("vault.")), []);
});

test("a key in the first message of a new chat, and in the title made from it, goes to the Vault", async () => {
  for (const by of [start, startSeated]) {
    const { hn, items, all } = await room();
    const { thread } = await by(hn.ctx, { kind: "chat", agentIds: [INTAKE], first: `use ${KEY} for the site`, title: `use ${KEY} for the site`, idempotencyKey: "s1" });
    assert.deepEqual(items.map((i) => i.value), [KEY], "kept once, for the message and the title");
    assert.equal(all().includes(KEY), false);
    assert.equal(thread["title"], `use ${items[0]!.handle} for the site`);
    assert.ok(all().includes(`"body":"use ${items[0]!.handle} for the site"`));
  }
});

test("a title that cuts through a key keeps no part of it", async () => {
  const cut = KEY.slice(0, 20);
  const { hn, all } = await room();
  await start(hn.ctx, { kind: "chat", agentIds: [INTAKE], first: `use ${KEY} for the site`, title: `use ${cut}...` });
  assert.equal(all().includes(cut), false);
});

test("a title that holds the beginning of a private key keeps nothing of it", async () => {
  const { hn, all } = await room();
  await start(hn.ctx, { kind: "chat", agentIds: [INTAKE], title: `look ${"-----BEGIN RSA PRIVATE"} KEY----- MIIEowIBAAKCAQEA7bq` });
  assert.equal(all().includes("MIIEow"), false);
});

test("a key in a side question goes the same way", async () => {
  const { hn, items, threadId, all } = await room();
  await aside(hn.ctx, { threadId, question: `is ${KEY} still good?`, idempotencyKey: "a1" });
  assert.deepEqual(items.map((i) => i.value), [KEY]);
  assert.equal(all().includes(KEY), false);
  assert.ok(all().includes(`The question: is ${items[0]!.handle} still good?`));
});

test("a new chat is not made when its key can not be kept", async () => {
  const { hn, all } = await room({ refuses: true });
  const before = hn.rows("SELECT id FROM chat_thread").length;
  await assert.rejects(start(hn.ctx, { kind: "chat", agentIds: [INTAKE], first: `use ${KEY}` }), (e: unknown) => /Nothing was sent/.test(JSON.stringify(e) + String(e)));
  assert.equal(hn.rows("SELECT id FROM chat_thread").length, before);
  assert.equal(all().includes(KEY), false);
});
