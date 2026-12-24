// Away ends when the person acts (L58): posting, approving, rejecting or finishing, on any device, ends it on the server, and the catch-up is made as them the next time their own app asks. What an agent does for them never ends it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { consumers } from "../impl.ts";
import { HOUR, MIN, NOW, alice, as, bob, bot } from "../fixtures/seed.ts";

const me = as(alice);
const ends = consumers["notifications.away_ends"];
const run = (h: ReturnType<typeof harness>, actor: string, name = "message.received") =>
  ends.run(h.ctxFor(null, as({ kind: "service", id: "svc_host" })), { name, payload: {}, actor, id: `evt_${name}_${actor}` });

test("the consumer reads exactly the events that are a person acting", () => {
  assert.deepEqual([...ends.on].sort(), ["message.received", "task.approved", "task.completed", "task.rejected"]);
});

test("a person's post or approval ends their Away, says so once, and leaves their catch-up waiting", async () => {
  const h = harness();
  await h.call("notifications.away.set", {}, me);
  h.advance(2 * HOUR);
  assert.deepEqual(await run(h, alice.id), [alice.id]);
  const said = h.events.filter((e) => e.name === "away.cleared").map((e) => [e.name, e.payload["by"]]);
  assert.deepEqual(await h.call("notifications.away.get", {}, me), { away: false, catchUp: true });
  assert.deepEqual(await run(h, alice.id, "task.approved"), [], "nothing is left to end");
  assert.deepEqual(said, [["away.cleared", "activity"]]);
});

test("the catch-up is made as the person the next time their own app asks, once", async () => {
  const h = harness();
  const since = NOW;
  await h.call("notifications.away.set", {}, me);
  h.advance(3 * HOUR);
  await run(h, alice.id);
  const asked: unknown[] = [];
  h.callee("home.away_digest", (i: unknown) => (asked.push(i), { digestId: "dgs_catch", items: 2 }));
  assert.deepEqual(await h.call("notifications.away.clear", {}, me), { waitedApprovals: 0, waitedDigest: 0, digestId: "dgs_catch" });
  assert.deepEqual(asked, [{ since }]);
  assert.deepEqual(await h.call("notifications.away.get", {}, me), { away: false });
  assert.deepEqual(await h.call("notifications.away.clear", {}, me), { waitedApprovals: 0, waitedDigest: 0 }, "it is sent once");
});

test("an agent's post, a service's, and another person's leave this person's Away as it was", async () => {
  const h = harness();
  await h.call("notifications.away.set", {}, me);
  h.advance(2 * HOUR);
  assert.deepEqual(await run(h, bot.id), []);
  assert.deepEqual(await run(h, "svc_host"), []);
  assert.deepEqual(await run(h, bob.id), []);
  assert.equal((await h.call("notifications.away.get", {}, me)).away, true);
});

test("an Away of a few minutes ends with no catch-up to make", async () => {
  const h = harness();
  await h.call("notifications.away.set", {}, me);
  h.advance(10 * MIN);
  await run(h, alice.id);
  assert.deepEqual(await h.call("notifications.away.get", {}, me), { away: false });
});

test("a person who is not away is not touched", async () => {
  const h = harness();
  assert.deepEqual(await run(h, alice.id), []);
  assert.deepEqual(h.events, []);
});
