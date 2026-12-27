// Nobody is added to a chat or channel who is suspended, removed or never was here. Somebody already in it is no trouble, and a project still changes the role of a suspended member. A booted server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";

test("nobody is added to a chat who is not active here", { timeout: 110_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const [ann, jon, sue, kim, lee] = [await join(d, "ann"), await join(d, "jon"), await join(d, "sue"), await join(d, "kim"), await join(d, "lee")];
  const chat = (await ok(d, ann.token, "chat.start", { kind: "chat", agentIds: [], personId: kim.personId, first: "Hello", idempotencyKey: "add-chat" })).thread.threadId as string;
  const channelId = (await ok(d, ann.token, "channels.create", { name: "room", visibility: "invite", memberIds: [kim.personId], idempotencyKey: "add-room" })).channel.channelId as string;
  const main = String(d.db!.all("SELECT mainThread FROM chat_channel WHERE id = ?", channelId)[0]!["mainThread"]);
  const inside = (thread: string) => d.db!.all("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL ORDER BY principal", thread).map((r) => String(r["principal"]));
  let n = 0;
  const toChat = (personId: string) => api(d, ann.token, "threads.members.add", { threadId: chat, personId, idempotencyKey: `add-${++n}` });
  const toRoom = (personIds: string[]) => api(d, ann.token, "channels.members.add", { channelId, personIds, idempotencyKey: `add-${++n}` });
  const { projectId } = await ok(d, d.token, "projects.create", { type: "project", title: "Launch", idempotencyKey: "add-project" });
  await ok(d, d.token, "projects.members.set", { projectId, principal: kim.personId, role: "member", idempotencyKey: "add-on" });

  await ok(d, d.token, "members.suspend", { personId: jon.personId, reason: "away" });
  await ok(d, d.token, "members.remove", { personId: sue.personId, plan: [] });
  const before = { chat: inside(chat), room: inside(main) };
  assert.ok(before.chat.includes(kim.personId) && before.room.includes(kim.personId), "the people in them are counted");
  for (const [what, personId] of [["suspended", jon.personId], ["removed", sue.personId], ["never here", "usr_nobodyatall"]] as const) {
    const a = await toChat(personId);
    assert.equal(a.status, 422, `chat, ${what}: ${JSON.stringify(a.data)}`);
    const b = await toRoom([lee.personId, personId]);
    assert.equal(b.status, 422, `channel, ${what}: ${JSON.stringify(b.data)}`);
    assert.deepEqual({ chat: inside(chat), room: inside(main) }, before, `${what}: nobody was added, not even the one who is here`);
  }

  await ok(d, d.token, "members.suspend", { personId: kim.personId, reason: "away" });
  assert.equal((await toChat(kim.personId)).status, 200, "somebody already in the chat changes nothing");
  assert.equal((await toRoom([kim.personId, lee.personId])).status, 200, "and does not stop the others");
  assert.ok(inside(main).includes(lee.personId));
  await ok(d, d.token, "projects.members.set", { projectId, principal: kim.personId, role: "guest", idempotencyKey: "add-role" });
  await ok(d, d.token, "projects.members.set", { projectId, principal: jon.personId, role: "member", idempotencyKey: "add-late" });

  await ok(d, d.token, "members.reactivate", { personId: jon.personId });
  assert.equal((await toChat(jon.personId)).status, 200, "once they are back they can be added");
  assert.equal((await toRoom([jon.personId])).status, 200);
});
