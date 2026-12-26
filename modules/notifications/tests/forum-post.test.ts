// A Forum post tells the people it names, in one notice each that opens the post. Who they are is the Forum's to say; nobody else hears anything, and no words of the post are in the notice.
// @reads /modules/notifications/migrations/0001_notifications_state.sql
// @reads /modules/notifications/migrations/0002_settings_effects.sql
// @reads /modules/notifications/migrations/0004_fanout_sent.sql
// @reads /modules/notifications/migrations/0005_fanout_email.sql
// @reads /modules/notifications/migrations/0006_email_record.sql
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, svc } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

const fan = consumers["notifications.fanout"];
const items = (h: Harness, to: string) =>
  h.sqlite.prepare("SELECT kind, title, subject_type AS type, subject_id AS id, count FROM notifications_items WHERE person = ? ORDER BY rowid").all(to).map((r) => ({ ...r }));
const posted = (postId: string) => ({ id: `evt_${postId}`, name: "forum.posted", payload: { postId } });
function rig(told: unknown): { h: Harness; deliver(postId: string): Promise<unknown> } {
  const h = harness();
  h.callee("access.principals.get", () => ({ principal: { name: "Rook" } }));
  h.callee("host.hook.call.forum.told", (() => told) as never);
  return { h, deliver: (postId) => fan.run(h.ctxFor(null, as(svc)), posted(postId) as never) };
}
const ROOK = { kind: "agent", id: "agt_rook" };

test("each person named hears it once, by the name of who wrote it, and the notice is about the post", async () => {
  assert.ok(fan.on.includes("forum.posted"), "the notices read the news of a post");
  const { h, deliver } = rig({ by: ROOK, people: [{ id: alice.id }] });
  await deliver("pst_1");
  await deliver("pst_1");
  assert.deepEqual(items(h, alice.id), [{ kind: "mention", title: "Rook mentioned you in the Forum", type: "post", id: "pst_1", count: 1 }], "the same news twice is one notice");
  assert.deepEqual(items(h, bob.id), []);
});

test("many posts by one agent are one notice that says how many; a person's posts each open their own", async () => {
  const { h, deliver } = rig({ by: ROOK, people: [{ id: alice.id }] });
  for (let i = 1; i <= 30; i++) await deliver(`pst_${i}`);
  assert.deepEqual(items(h, alice.id), [{ kind: "mention", title: "Rook mentioned you in 30 posts in the Forum", type: "post", id: "pst_1", count: 30 }]);
  const p = rig({ by: { kind: "person", id: bob.id }, people: [{ id: alice.id }] });
  await p.deliver("pst_1");
  await p.deliver("pst_2");
  assert.deepEqual(items(p.h, alice.id).map((x) => x.id), ["pst_1", "pst_2"]);
});

test("a person whose agent was answered reads that there is a reply, not that somebody named them", async () => {
  const { h, deliver } = rig({ by: ROOK, people: [{ id: alice.id, answered: true }] });
  await deliver("pst_1");
  assert.deepEqual(items(h, alice.id), [{ kind: "reply.followed", title: "New reply on the Forum", type: "post", id: "pst_1", count: 1 }]);
});

test("a post that is gone, or that tells nobody, files nothing; a Forum that cannot answer leaves the news to be delivered again", async () => {
  for (const told of [null, { by: ROOK, people: [] }]) {
    const { h, deliver } = rig(told);
    await deliver("pst_1");
    assert.deepEqual(items(h, alice.id), []);
  }
  const { h, deliver } = rig(null);
  h.callee("host.hook.call.forum.told", () => {
    throw new Error("down");
  });
  await assert.rejects(async () => deliver("pst_1"), /down/);
});
