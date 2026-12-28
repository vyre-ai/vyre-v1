// A message is never lost on a weak line: it is kept until the server has it, and sent again with the same key after a reload.
import assert from "node:assert/strict";
import test from "node:test";
import { backWhy, deliver, keep, keepIn, keyFor, letGo, onItsWay, resend, takeOld, unsent } from "./outbox.ts";
import type { Unsent } from "./outbox.ts";

const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const one = (over: Partial<Unsent> = {}): Unsent => ({ key: "k1", me: "usr_a", thread: "th", text: "Hello", at: 1000, ...over });
const never = () => new Promise<boolean>(() => undefined);

test("a message is kept while the server has not answered, and gone once it has", async () => {
  keepIn(disk());
  let answer = (_ok: boolean): void => undefined;
  const going = deliver(one(), () => new Promise<boolean>((r) => (answer = r)));
  assert.deepEqual(unsent("th", "usr_a").map((e) => e.text), ["Hello"]);
  answer(true);
  await going;
  assert.deepEqual(unsent("th", "usr_a"), []);
});

test("a message the server refused is not kept: its words go back to the box", async () => {
  keepIn(disk());
  await assert.rejects(deliver(one(), async () => { throw new Error("no"); }));
  assert.deepEqual(unsent("th", "usr_a"), []);
});

test("after a reload it is sent again with the same key, only for the person who wrote it", async () => {
  const d = disk();
  keepIn(d);
  void deliver(one(), never);
  keepIn(d); // the page is loaded again: nothing is in flight any more
  const sent: Unsent[] = [];
  const post = async (e: Unsent) => (sent.push(e), true);
  await resend("usr_b", 2000, post);
  assert.equal(sent.length, 0);
  await resend("usr_a", 2000, post);
  assert.deepEqual(sent.map((e) => [e.key, e.thread, e.text]), [["k1", "th", "Hello"]]);
  assert.deepEqual(unsent("th", "usr_a"), []);
});

test("a message still going out is not sent twice, and an old one is not sent by itself", async () => {
  keepIn(disk());
  let posts = 0;
  void deliver(one(), () => (posts++, never()));
  await resend("usr_a", 2000, async () => (posts++, true));
  assert.equal(posts, 1);
  const d = disk();
  keepIn(d);
  void deliver(one(), never);
  keepIn(d);
  await resend("usr_a", 1000 + 11 * 60_000, async () => (posts++, true));
  assert.equal(posts, 1);
  assert.equal(unsent("th", "usr_a").length, 1);
});

const full = () => ({ getItem: () => null, setItem: (): void => { throw new Error("QuotaExceededError"); } });

test("a browser that cannot keep it says so, and the message still shows while the page is open", () => {
  keepIn(disk());
  assert.equal(keep(one()), true);
  for (const d of [full(), null]) {
    keepIn(d);
    assert.equal(keep(one()), false);
    assert.deepEqual(unsent("th", "usr_a").map((e) => e.text), ["Hello"]);
  }
});

test("the same words still on their way are known, so a second press says nothing twice", () => {
  keepIn(full());
  void deliver(one(), never);
  assert.equal(onItsWay(one({ key: "k2" })), true);
  assert.equal(onItsWay(one({ key: "k2", text: "Other" })), false);
  assert.equal(onItsWay(one()), false);
});

test("the server got it and only its answer was lost: the same words sent again keep their key, so they are posted once", async () => {
  keepIn(disk());
  const e = one({ key: keyFor("usr_a", "th", "Hello", 1000) });
  await assert.rejects(deliver(e, async () => { throw new Error("connection lost"); }));
  assert.equal(keyFor("usr_a", "th", "Hello", 5000), e.key);
  // other words, another chat or another person are another message
  assert.notEqual(keyFor("usr_a", "th", "Bye", 5000), e.key);
  assert.notEqual(keyFor("usr_a", "th2", "Hello", 5000), e.key);
  assert.notEqual(keyFor("usr_b", "th", "Hello", 5000), e.key);
  await deliver(one({ key: e.key }), async () => true);
  assert.notEqual(keyFor("usr_a", "th", "Hello", 5000), e.key, "once it arrived, saying it again is a new message");
});

test("words the server said no to get a new key next time", async () => {
  keepIn(disk());
  await assert.rejects(deliver(one(), async () => { throw Object.assign(new Error("no"), { code: "permission_denied" }); }));
  assert.notEqual(keyFor("usr_a", "th", "Hello", 5000), "k1");
});

test("words that did not get through stay on the device until they are sent or deleted", async () => {
  const d = disk();
  keepIn(d);
  await assert.rejects(deliver(one(), async () => { throw new Error("offline"); }));
  keepIn(d); // the page is loaded again
  assert.deepEqual(unsent("th", "usr_a"), [], "not shown as Sending");
  let sent = 0;
  await resend("usr_a", 2000, async () => (sent++, true));
  assert.equal(sent, 0, "the person was told it was not sent, so it does not go out by itself");
  assert.deepEqual(takeOld("th", "usr_a", 2000), ["Hello"]);
  keepIn(d);
  assert.deepEqual(takeOld("th", "usr_a", 90 * 60_000), ["Hello"], "still there after another reload");
  assert.equal(keyFor("usr_a", "th", "Hello", 90 * 60_000), "k1");
  letGo("th", "usr_a"); // the person emptied the box
  assert.deepEqual(takeOld("th", "usr_a", 3000), []);
});

test("once something is sent in that chat, the words that were waiting in its box are let go", async () => {
  keepIn(disk());
  await assert.rejects(deliver(one(), async () => { throw new Error("offline"); }));
  await deliver(one({ key: "k2", text: "Hello again" }), async () => true);
  assert.deepEqual(takeOld("th", "usr_a", 3000), []);
});

test('changed words that fail again take the place of the old ones: the box never holds both', async () => {
  keepIn(disk());
  const offline = async (): Promise<boolean> => { throw new Error('offline'); };
  await assert.rejects(deliver(one({ text: 'Call Ada' }), offline));
  await assert.rejects(deliver(one({ key: 'k2', text: 'Call Ada today' }), offline));
  assert.deepEqual(takeOld('th', 'usr_a', 3000), ['Call Ada today']);
});

test("two messages that wait for one box are never joined: it holds one, and sending that one keeps the other", async () => {
  keepIn(disk());
  const offline = async (): Promise<boolean> => { throw new Error("offline"); };
  await assert.rejects(deliver(one({ key: "chat", text: "A" }), offline));
  await assert.rejects(deliver(one({ key: "home", text: "B", from: "" }), offline));
  assert.deepEqual(takeOld("th", "usr_a", 3000), ["A"], "its own comes first");
  await deliver(one({ key: "chat", text: "A" }), async () => true);
  assert.deepEqual(takeOld("th", "usr_a", 3000), ["B"]);
  assert.equal(keyFor("usr_a", "th", "B"), "home");
});

test("a yes that did not get through is never sent by itself: something to approve may have come up since", async () => {
  keepIn(disk());
  keep(one({ text: "Yes, send it" }));
  let sent = 0;
  await resend("usr_a", 2000, async () => (sent++, true));
  assert.equal(sent, 0);
  assert.deepEqual(takeOld("th", "usr_a", 3000), ["Yes, send it"]);
});

test("pressed words that came back into the box stay a press, also with the person's own words beside them", async () => {
  const no = Object.assign(new Error("no"), { code: "permission_denied" });
  for (const [how, err] of [["no line", new TypeError("Failed to fetch")], ["refused", no]] as const) {
    keepIn(disk());
    const key = keyFor("usr_a", "th", "Message Noah", true);
    await assert.rejects(deliver(one({ key, text: "Message Noah" }), async () => { throw err; }));
    assert.match(keyFor("usr_a", "th", "Message Noah"), /^pick_/, how);
    assert.match(keyFor("usr_a", "th", "Message Noah half a thought"), /^pick_/, how);
    assert.notEqual(keyFor("usr_a", "th", "Message Noah half a thought"), key, how);
    assert.doesNotMatch(keyFor("usr_a", "th", "Something of my own"), /^pick_/, how);
    assert.doesNotMatch(keyFor("usr_a", "other", "Message Noah half a thought"), /^pick_/, how);
    letGo("th", "usr_a"); // the box was emptied
    assert.doesNotMatch(keyFor("usr_a", "th", "Message Noah half a thought"), /^pick_/, how);
  }
});

test("pressed words stay a press after a second failure, when only the person's own half is changed", async () => {
  keepIn(disk());
  const lost = async (): Promise<boolean> => { throw new TypeError("Failed to fetch"); };
  const send = (text: string, pressed = false) => assert.rejects(deliver(one({ key: keyFor("usr_a", "th", text, pressed), text }), lost));
  await send("Message Noah", true);
  await send("Message Noah half a thought");
  assert.match(keyFor("usr_a", "th", "Message Noah and be quick"), /^pick_/);
  assert.doesNotMatch(keyFor("usr_a", "th", "Something of my own"), /^pick_/);
});


test("a refused pressed option kept on retry comes back with its note", async () => {
  const d = disk();
  keepIn(d);
  const key = keyFor("usr_a", "th", "Message Noah", true);
  keep(one({ key, text: "Message Noah", picked: "Message Noah", offline: true }));
  const no = Object.assign(new Error("no"), { code: "permission.denied" });
  await resend("usr_a", 2000, async () => { throw no; });
  keepIn(d);
  assert.deepEqual(takeOld("th", "usr_a", 2000), ["Message Noah"]);
  assert.match(backWhy("th", "usr_a"), /access/i);
});
