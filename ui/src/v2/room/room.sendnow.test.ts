// Send now and Move to background, from the keys and the words: what goes out, and what the screen says happened.
import test from "node:test";
import assert from "node:assert/strict";
import { textOf } from "./vnode.ts";
import { boot, q, acts, settle } from "./test-boot.ts";
import { GOES_ON } from "./queued.ts";
import { NOTHING_RUNS, PAIR_MS } from "./send-now.ts";

type Got = Awaited<ReturnType<typeof boot>>;
const did = (got: Got, a: string) => got.sample.log.filter((l) => l.a === a);
const answers = (got: Got, name: string, out: unknown): void => {
  const act = got.sample.data.act.bind(got.sample.data);
  got.sample.data.act = ((a: string, i: unknown) => (a === name ? (got.sample.log.push({ a, input: i }), Promise.resolve(out)) : act(a as never, i as never))) as typeof got.sample.data.act;
};
async function atWork(): Promise<Got> {
  const got = await boot();
  await got.room.act("thread", { id: "replies" });
  await settle();
  assert.ok(got.room.state.view?.live, "the sample thread has an agent at work");
  return got;
}
const ctrl = { ctrl: true };

for (const [name, mods] of [["Ctrl+Enter", { ctrl: true }], ["Cmd+Enter", { meta: true }]] as const)
  test(`${name} sends the words in the box and has them read at once`, async () => {
    const got = await atWork();
    got.room.input("field", "use the new plan");
    assert.equal(got.room.key("field", "Enter", mods), true);
    await settle();
    assert.equal(did(got, "room.send").length, 1);
    assert.equal(did(got, "room.now").length, 1);
    const said = got.room.state.view!.messages.findLast((m) => m.k === "m" && m.by === got.room.state.me);
    assert.equal((did(got, "room.now")[0]!.input as { message: string }).message, said?.id);
    assert.equal(got.room.state.draft, "");
    assert.equal(q(got.room, "rm-waits").length, 0);
    assert.equal(got.room.state.notice, GOES_ON);
  });

test("Ctrl+Enter on an empty box sends the waiting message now", async () => {
  const got = await atWork();
  got.room.input("field", "one");
  await got.room.act("send");
  await settle();
  got.room.key("field", "Enter", ctrl);
  await settle();
  assert.equal(did(got, "room.now").length, 1);
});

test("Ctrl+Enter while nobody works is a plain send", async () => {
  const got = await boot();
  got.room.input("field", "hello");
  got.room.key("field", "Enter", ctrl);
  await settle();
  assert.equal(did(got, "room.send").length, 1);
  assert.equal(did(got, "room.now").length, 0);
});

test("when the work could not move, the screen says the agent broke off", async () => {
  const got = await atWork();
  answers(got, "room.now", { how: "cut_in", moved: 0 });
  got.room.input("field", "use the new plan");
  got.room.key("field", "Enter", ctrl);
  await settle();
  assert.match(got.room.state.notice ?? "", /^\S+ broke off to answer this first\.$/);
});

test("Ctrl+B moves the running command, and says when there was nothing to move", async () => {
  const got = await atWork();
  assert.equal(got.room.key("field", "b", ctrl), true);
  await settle();
  assert.equal(did(got, "room.background").length, 1);
  assert.equal(got.room.state.notice, GOES_ON);
  answers(got, "room.background", { how: "nothing", moved: 0 });
  got.room.key("field", "b", ctrl);
  await settle();
  assert.equal(got.room.state.notice, NOTHING_RUNS);
});

test("Ctrl+B while nobody works stays the browser's own key", async () => {
  const got = await boot();
  assert.equal(got.room.key("field", "b", ctrl), false);
  await settle();
  assert.equal(did(got, "room.background").length, 0);
});

test("a held key counts once", async () => {
  const got = await atWork();
  got.room.key("field", "b", { ctrl: true, repeat: true });
  got.room.key("field", "Enter", { ctrl: true, repeat: true });
  await settle();
  assert.equal(did(got, "room.background").length + did(got, "room.now").length, 0);
});

test("Ctrl+X then Ctrl+S sends now, Ctrl+X then Ctrl+B moves; letting go of Ctrl between them does not matter", async () => {
  const got = await atWork();
  got.room.input("field", "use the new plan");
  assert.equal(got.room.key("field", "x", ctrl), true);
  got.room.key("field", "Control", ctrl);
  assert.equal(got.room.key("field", "s", ctrl), true);
  await settle();
  assert.equal(did(got, "room.now").length, 1);
  got.room.key("field", "x", ctrl);
  got.room.key("field", "b", ctrl);
  await settle();
  assert.equal(did(got, "room.background").length, 1);
});

test("Ctrl+X with words selected is a cut, and starts nothing", async () => {
  const got = await atWork();
  assert.equal(got.room.key("field", "x", { ctrl: true, picked: true }), false);
  assert.equal(got.room.key("field", "s", ctrl), false);
});

test("a paste between the two keys goes through, and ends the wait", async () => {
  const got = await atWork();
  got.room.key("field", "x", ctrl);
  assert.equal(got.room.key("field", "v", ctrl), false, "the browser pastes");
  got.room.input("field", "pasted words");
  assert.equal(got.room.key("field", "s", ctrl), false);
  assert.equal(got.room.state.draft, "pasted words");
});

test("the second key that comes too late does nothing", async () => {
  const got = await atWork();
  got.room.key("field", "x", ctrl);
  got.clock.advance(PAIR_MS + 1);
  assert.equal(got.room.key("field", "s", ctrl), false);
});

test("Up in an empty box takes the waiting message back", async () => {
  const got = await atWork();
  got.room.input("field", "one");
  await got.room.act("send");
  await settle();
  assert.equal(got.room.key("field", "ArrowUp"), true);
  await settle();
  assert.equal(got.room.state.draft, "one");
  assert.equal(did(got, "room.unqueue").length, 1);
});

test("a message sent with a file while an agent works waits too", async () => {
  const got = await atWork();
  got.room.addFiles([new File(["a"], "a.txt")]);
  got.room.input("field", "read this");
  await got.room.act("send");
  await settle();
  assert.equal(q(got.room, "rm-waits").length, 1);
});

/** A chat with an agent at work, opened anew with a message from before in it; the server answers what still waits. */
async function opened(waits: () => string[] | Error): Promise<Got & { asked: () => number }> {
  const first = await atWork();
  const v = structuredClone(first.room.state.view!);
  v.messages.push({ k: "m", id: "from-before", day: "Today", at: "now", by: first.room.state.me, text: "from before", seenBy: [] });
  const got = await boot();
  const get = got.sample.data.get.bind(got.sample.data);
  let asked = 0;
  got.sample.data.get = (async (n: string, i: unknown) => {
    if (n === "room.thread" && (i as { thread: string }).thread === "replies") return structuredClone(v);
    if (n !== "room.waits") return get(n as never, i as never);
    asked++;
    const out = waits();
    if (out instanceof Error) throw out;
    return out;
  }) as typeof got.sample.data.get;
  await got.room.act("thread", { id: "replies" });
  await settle();
  return Object.assign(got, { asked: () => asked });
}

test("after a reload a message that still waits has Send now and Edit again", async () => {
  const got = await opened(() => ["from-before"]);
  assert.equal(q(got.room, "rm-waits").length, 1);
  assert.equal(textOf(acts(got.room, "queued-now")[0]!), "Send now");
  assert.equal((acts(got.room, "queued-edit")[0]!.data as { id: string }).id, "from-before");
});

test("a message that reaches the screen before the waiting list knows it still gets its line", async () => {
  let there = false;
  const got = await opened(() => (there ? ["from-before"] : []));
  assert.equal(q(got.room, "rm-waits").length, 0);
  there = true;
  got.clock.advance(5000);
  await settle();
  assert.equal(q(got.room, "rm-waits").length, 1);
});

test("what no longer waits shows nothing, and is asked for twice at most", async () => {
  const got = await opened(() => []);
  assert.equal(q(got.room, "rm-waits").length, 0);
  assert.equal(got.asked(), 1);
  for (let i = 0; i < 3; i++) {
    got.clock.advance(5000);
    await settle();
    await got.room.act("thread", { id: "replies" });
    await settle();
  }
  assert.equal(got.asked(), 2);
});

test("a waiting list that can not be read leaves the chat as it is", async () => {
  const got = await opened(() => new Error("line down"));
  assert.ok(got.room.state.view);
  assert.equal(q(got.room, "rm-waits").length, 0);
});

test("Escape stops the work from anywhere in the chat once nothing else is open", async () => {
  const got = await atWork();
  await got.room.act("menu");
  assert.equal(got.room.key("filter", "Escape"), true);
  assert.equal(got.room.state.menu.open, false, "the open list closes first");
  await settle();
  assert.equal(did(got, "room.stop").length, 0, "closing the list does not stop the work");
  assert.equal(got.room.key("menu", "Escape", { repeat: true }), true, "a held Escape is still the chat's key");
  await settle();
  assert.equal(did(got, "room.stop").length, 0, "a held Escape does not stop");
  assert.equal(got.room.key("menu", "Escape"), true, "Escape on a button or anywhere else in the chat still stops");
  await settle();
  assert.equal(did(got, "room.stop").length, 1);
});
