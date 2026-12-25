// "/btw": a side question gets its own card above the box and is not a message in the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { textOf } from "./vnode.ts";
import { sideQuestion } from "./aside.ts";
import { messagesOf } from "./live.ts";
import { boot, q, acts, settle } from "./test-boot.ts";

test("only /btw with words after it is a side question", () => {
  assert.equal(sideQuestion("/btw what is left?"), "what is left?");
  assert.equal(sideQuestion("/btw"), null);
  assert.equal(sideQuestion("see /btw later"), null);
});

async function asked(answer?: string) {
  const got = await boot();
  const get = got.sample.data.get.bind(got.sample.data);
  got.sample.data.get = ((name: string, input: unknown) => (name === "room.aside" ? Promise.resolve(answer ? { answer } : {}) : get(name as never, input as never))) as typeof got.sample.data.get;
  got.room.input("field", "/btw how many are left?");
  await got.room.act("send");
  await settle();
  return got;
}
const did = (got: Awaited<ReturnType<typeof boot>>, a: string) => got.sample.log.filter((l) => l.a === a);

test("the question shows on a card, nothing is posted to the chat, and Keep waits for an answer", async () => {
  const got = await asked();
  assert.equal(did(got, "room.send").length, 0);
  assert.equal((did(got, "room.aside.ask")[0]!.input as { question: string }).question, "how many are left?");
  assert.match(textOf(q(got.room, "rm-aside")[0]!), /how many are left\?/);
  assert.equal(acts(got.room, "aside-keep").length, 0);
  assert.equal(got.room.state.draft, "");
});

test("an answer can be kept, and the card goes", async () => {
  const got = await asked("61 of 94.");
  assert.match(textOf(q(got.room, "rm-aside")[0]!), /61 of 94/);
  await got.room.act("aside-keep");
  await settle();
  assert.equal(did(got, "room.aside.keep").length, 1);
  assert.equal(q(got.room, "rm-aside").length, 0);
});

test("Close puts the side question away", async () => {
  const got = await asked("61 of 94.");
  await got.room.act("aside-close");
  await settle();
  assert.equal(did(got, "room.aside.close").length, 1);
  assert.equal(q(got.room, "rm-aside").length, 0);
});

test("/btw with a file attached is not posted to the chat: it says why and keeps both", async () => {
  const got = await boot();
  got.room.addFiles([new File(["x"], "a.txt")]);
  got.room.input("field", "/btw what is this?");
  await got.room.act("send");
  await settle();
  assert.equal(did(got, "room.send").length, 0);
  assert.equal(did(got, "room.aside.ask").length, 0);
  assert.match(got.room.state.notice ?? "", /can.t carry a file/);
  assert.equal(got.room.state.draft, "/btw what is this?");
  assert.equal(q(got.room, "rm-files").length, 1);
});

test("Keep pressed twice puts it in the chat once", async () => {
  const got = await asked("61 of 94.");
  await Promise.all([got.room.act("aside-keep"), got.room.act("aside-keep")]);
  await settle();
  assert.equal(did(got, "room.aside.keep").length, 1);
});

test("an answer that failed is said, with no Keep", async () => {
  const got = await boot();
  const get = got.sample.data.get.bind(got.sample.data);
  got.sample.data.get = ((name: string, input: unknown) => (name === "room.aside" ? Promise.resolve({ failed: true }) : get(name as never, input as never))) as typeof got.sample.data.get;
  got.room.input("field", "/btw how many are left?");
  await got.room.act("send");
  await settle();
  const card = textOf(q(got.room, "rm-aside")[0]!);
  assert.match(card, /got no answer/);
  assert.doesNotMatch(card, /Looking/);
  assert.equal(acts(got.room, "aside-keep").length, 0);
});

test("a bare /btw is not posted for everyone: it stays in the box", async () => {
  const got = await boot();
  got.room.input("field", "/btw ");
  await got.room.act("send");
  await settle();
  assert.equal(did(got, "room.send").length, 0);
  assert.equal(got.room.state.draft.trim(), "/btw");
  assert.match(got.room.state.notice ?? "", /after \/btw/);
});

test("a kept side question shows its answer in the chat", () => {
  const row = { messageId: "m1", threadId: "t", threadSeq: 1, author: { kind: "person", id: "me" }, kind: "system", body: "Aside: how many?", createdAt: 1, attachments: [], mentions: [], blocks: [{ type: "link_card", data: { icon: "thread", lead: "Aside", title: "how many?", body: "61 of 94." } }] };
  const [m] = messagesOf(row as never);
  assert.equal(m?.k, "m");
  assert.match(m && "text" in m ? m.text : "", /how many\?[\s\S]*61 of 94\./);
});
