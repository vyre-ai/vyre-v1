// Writing while an agent works: the message says it waits, goes now on a second Enter or "Now", and can be taken back.
import test from "node:test";
import assert from "node:assert/strict";
import { textOf } from "./vnode.ts";
import { boot, q, acts, settle } from "./test-boot.ts";

/** The sample thread "replies" has an agent at work, so nothing is answered at once. */
async function working() {
  const got = await boot();
  await got.room.act("thread", { id: "replies" });
  await settle();
  assert.ok(got.room.state.view?.live, "the sample thread has an agent at work");
  got.room.input("field", "and check the prices");
  await got.room.act("send");
  await settle();
  return got;
}
const did = (got: Awaited<ReturnType<typeof boot>>, a: string) => got.sample.log.filter((l) => l.a === a);

test("sent while it works: the message says who reads it next, with Now and Edit", async () => {
  const got = await working();
  assert.equal(q(got.room, "rm-waits").length, 1);
  assert.match(textOf(q(got.room, "rm-waits")[0]!), /^\S+ reads this next/);
  assert.equal(textOf(acts(got.room, "queued-now")[0]!), "Send now");
  assert.equal(acts(got.room, "queued-edit").length, 1);
});

test("sent while nobody works: no such line", async () => {
  const got = await boot();
  assert.equal(got.room.state.view!.live, undefined);
  got.room.input("field", "hello");
  await got.room.act("send");
  await settle();
  assert.equal(q(got.room, "rm-waits").length, 0);
});

test("Enter again on the empty box sends it now, once", async () => {
  const got = await working();
  got.room.key("field", "Enter");
  await settle();
  assert.equal(did(got, "room.now").length, 1);
  assert.equal(q(got.room, "rm-waits").length, 0);
});

test("Edit takes it out of the chat and puts the words back in the box, before what was typed since", async () => {
  const got = await working();
  got.room.input("field", "tomorrow");
  const id = (acts(got.room, "queued-edit")[0]!.data as { id: string }).id;
  await got.room.act("queued-edit", { id });
  await settle();
  assert.equal(got.room.state.draft, "and check the prices tomorrow");
  // out of the agent's queue is not out of the chat: both are asked, or the old words stay beside the new ones
  assert.equal(did(got, "room.unqueue").length, 1);
  assert.equal(did(got, "room.unsay").length, 1);
  assert.equal(got.room.state.view!.messages.some((m) => m.id === id), false);
});

test("Edit that comes too late says so and leaves the box alone", async () => {
  const got = await working();
  const id = (acts(got.room, "queued-edit")[0]!.data as { id: string }).id;
  const act = got.sample.data.act.bind(got.sample.data);
  got.sample.data.act = ((a: string, i: unknown) => (a === "room.unqueue" ? Promise.resolve({ dropped: false }) : act(a as never, i as never))) as typeof got.sample.data.act;
  await got.room.act("queued-edit", { id });
  await settle();
  assert.match(got.room.state.notice ?? "", /already been read/);
  assert.equal(got.room.state.draft, "");
});

test("two quick presses on Now send it once", async () => {
  const got = await working();
  const id = (acts(got.room, "queued-now")[0]!.data as { id: string }).id;
  await Promise.all([got.room.act("queued-now", { id }), got.room.act("queued-now", { id })]);
  await settle();
  assert.equal(did(got, "room.now").length, 1);
});

const cut = (got: Awaited<ReturnType<typeof boot>>, name: string): void => {
  const act = got.sample.data.act.bind(got.sample.data);
  got.sample.data.act = ((a: string, i: unknown) => (a === name ? Promise.reject(new Error("line down")) : act(a as never, i as never))) as typeof got.sample.data.act;
};
const press = async (got: Awaited<ReturnType<typeof boot>>, act: string): Promise<void> => {
  await got.room.act(act, { id: (acts(got.room, act)[0]!.data as { id: string }).id });
  await settle();
};

test("Edit that could not reach the server leaves Now and Edit to try again", async () => {
  const got = await working();
  cut(got, "room.unqueue");
  await press(got, "queued-edit");
  assert.equal(q(got.room, "rm-waits").length, 1);
});

test("Edit that lost the line halfway still gives the words back, and says the old message stands", async () => {
  const got = await working();
  cut(got, "room.unsay");
  await press(got, "queued-edit");
  assert.equal(got.room.state.draft, "and check the prices");
  assert.match(got.room.state.notice ?? "", /still in the chat/);
});

test("a held-down Enter does not stop the agent", async () => {
  const got = await working();
  got.room.key("field", "Enter", { repeat: true });
  await settle();
  assert.equal(did(got, "room.now").length, 0);
});

// Edit and Delete in the message menu change only what the chat shows: the agent would still read the old words
test("a waiting message offers no second Edit or Delete in its menu, and Up does not open the editor", async () => {
  const got = await working();
  const id = (acts(got.room, "queued-edit")[0]!.data as { id: string }).id;
  await got.room.act("msgmenu", { id });
  assert.equal(acts(got.room, "msglink").length, 1, "the menu is open");
  assert.equal(acts(got.room, "msgedit").length, 0);
  assert.equal(acts(got.room, "msgdel").length, 0);
  got.room.key("field", "ArrowUp");
  assert.equal(got.room.state.msg?.edit, undefined);
});

test("Edit on a waiting message closes the reply line that pointed at it, so the new words can go", async () => {
  const got = await working();
  const id = (acts(got.room, "queued-edit")[0]!.data as { id: string }).id;
  await got.room.act("reply", { id });
  assert.equal(got.room.state.msg?.quote?.id, id);
  await got.room.act("queued-edit", { id });
  await settle();
  assert.equal(got.room.state.msg?.quote, undefined);
});
