// What an invite gave a guest on a channel goes when they are off its list (24 Dec 2026): at once when they are taken out or leave, and at the first start for the ones taken out before that was so. What
// somebody gave by hand stays, a guest who is still in keeps theirs. The list alone lets nobody back in: they need access too, given by hand (an invite always makes a new account).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, clock, waitFor } from "./memory-live-kit.ts";
import { ok, standIn } from "./member-key-kit.ts";
import { world } from "./guest-channel-kit.ts";

type World = Awaited<ReturnType<typeof world>>;
type Daemon = World["d"];
const access = async (d: Daemon, channelId: string, personId: string): Promise<Array<{ id: string; source?: string }>> =>
  (await ok(d, d.token, "access.grants.list", { resource: { type: "channel", id: channelId }, subject: { kind: "person", id: personId } })).grants;
const gone = (d: Daemon, channelId: string, personId: string) =>
  waitFor(async () => ((await access(d, channelId, personId)).some((g) => g.source?.startsWith("invite:")) ? null : true), 20_000);

for (const how of ["is removed", "leaves"] as const)
  test(`a guest who ${how} loses what the invite gave them there; added again they are in, and access somebody shared by hand is never taken back for them`, async () => {
    const w = await world();
    try {
      const g = await w.invite(w.pub, "reply", "out@example.com", "outguest");
      const stays = await w.invite(w.pub, "reply", "stays@example.com", "staysguest");
      const ids = { channelId: w.pub.channelId, personId: g.personId };
      assert.equal((await access(w.d, ids.channelId, ids.personId)).length, 1, "the invite gave them the channel");
      if (how === "leaves") assert.equal((await g.call("channels.leave", { channelId: ids.channelId })).status, 200);
      else await w.o("channels.members.remove", ids);
      await gone(w.d, ids.channelId, ids.personId);
      assert.equal((await access(w.d, ids.channelId, stays.personId)).length, 1, "another guest keeps theirs");
      assert.equal((await stays.call("chat.messages.list", { threadId: w.pub.mainThreadId })).status, 200);

      // added again, whoever adds them gives the access with it
      await w.o("channels.members.add", { channelId: ids.channelId, personIds: [ids.personId] });
      assert.equal((await g.call("chat.messages.list", { threadId: w.pub.mainThreadId })).status, 200, "added: in");
      // access somebody shares by hand carries neither label: it is theirs to take away, not ours
      await w.o("access.share", { resource: { type: "channel", id: ids.channelId }, subject: { kind: "person", id: ids.personId }, level: "view" });
      assert.equal((await g.call("chat.messages.list", { threadId: w.pub.mainThreadId })).status, 200, "on the list with access: in");
      await w.o("channels.members.remove", ids);
      assert.equal((await g.call("chat.messages.list", { threadId: w.pub.mainThreadId })).status, 404, "off the list: out");
      await waitFor(async () => ((await access(w.d, ids.channelId, ids.personId)).some((x) => x.source) ? null : true), 20_000);
      assert.equal((await access(w.d, ids.channelId, ids.personId)).length, 1, "and what was given by hand is still there");
    } finally {
      await w.stop();
    }
  });

test("guests taken out before the update: closed at the first start, and the owner reads it once", async () => {
  const w = await world();
  let d = w.d;
  try {
    const out = await w.invite(w.pub, "reply", "old@example.com", "oldguest");
    const quiet = await w.invite(w.priv, "reply", "quiet@example.com", "quietguest");
    const stays = await w.invite(w.pub, "reply", "stays@example.com", "staysguest");
    await d.stop();
    // what 1.0 left: off the list, the access still there, and nobody ever cleaned up
    const age = () => {
      const db = new DatabaseSync(path.join(w.dir, "modules.db"));
      for (const [c, p] of [[w.pub, out], [w.priv, quiet]] as const)
        assert.equal(db.prepare("UPDATE chat_thread_member SET deleted_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL").run(clock.t, c.mainThreadId, p.personId).changes, 1);
      db.prepare("DELETE FROM chat_cleanup_done WHERE name = 'guests_left_over_v1'").run();
      db.close();
    };
    age();
    clock.t += 5_000;
    d = await boot(w.dir, standIn);
    await gone(d, w.pub.channelId, out.personId);
    await gone(d, w.priv.channelId, quiet.personId);
    assert.equal((await access(d, w.pub.channelId, stays.personId)).length, 1, "a guest who is in keeps theirs");
    const notes = async () =>
      ((await ok(d, d.token, "tasks.list", { scope: "all" })).tasks as Array<{ title: string; summary?: string }>).filter((t) => /guest/i.test(t.title));
    const said = await waitFor(async () => ((await notes()).length > 0 ? notes() : null), 20_000);
    assert.equal(said.length, 1);
    assert.match(JSON.stringify(said[0]), /oldguest in #partners/);
    assert.doesNotMatch(JSON.stringify(said[0]), /quietguest|staysguest/, "an invite-only channel was closed to them all along");
    await d.stop();
    d = await boot(w.dir, standIn);
    assert.equal((await notes()).length, 1, "once, not at every start");
  } finally {
    w.d = d;
    await d.stop();
    const { rmSync } = await import("node:fs");
    rmSync(w.dir, { recursive: true, force: true });
  }
});
