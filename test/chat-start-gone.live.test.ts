// A new chat or channel is not made with somebody who is suspended, removed or never was here. A chat that already exists still opens, so what was said can be read. A booted server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";

test("nobody starts a chat with a person who is not active here", { timeout: 110_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const [ann, jon, sue, kim] = [await join(d, "ann"), await join(d, "jon"), await join(d, "sue"), await join(d, "kim")];
  let n = 0;
  const dm = (token: string, personId: string) => api(d, token, "chat.start", { kind: "chat", agentIds: [], personId, first: "Hello", idempotencyKey: `gone-${++n}` });

  const old = await dm(ann.token, jon.personId);
  assert.equal(old.status, 200, JSON.stringify(old.data));
  const own = (await ok(d, ann.token, "chat.start", { kind: "chat", agentIds: [], personId: kim.personId, idempotencyKey: "gone-own" })).thread;
  await ok(d, d.token, "members.suspend", { personId: jon.personId, reason: "away" });
  await ok(d, d.token, "members.remove", { personId: sue.personId, plan: [] });

  const count = async (token: string) => ((await ok(d, token, "threads.list", {})).threads as unknown[]).length;
  for (const who of [{ name: "the owner", token: d.token }, { name: "a member", token: ann.token }]) {
    const before = await count(who.token);
    for (const [what, personId] of [["suspended", jon.personId], ["removed", sue.personId], ["never here", "usr_nobodyatall"]] as const) {
      if (!(what === "suspended" && who.token === ann.token)) {
        const r = await dm(who.token, personId);
        assert.equal(r.status, 422, `${who.name}, ${what}: ${JSON.stringify(r.data)}`);
      }
      const ch = await api(d, who.token, "channels.create", { name: `room ${++n}`, visibility: "invite", memberIds: [personId], idempotencyKey: `gone-${n}` });
      assert.equal(ch.status, 422, `channel, ${who.name}, ${what}: ${JSON.stringify(ch.data)}`);
      if (who.token === ann.token) {
        const up = await api(d, who.token, "threads.make_channel", { threadId: own.threadId, personId, idempotencyKey: `gone-${++n}` });
        assert.equal(up.status, 422, `chat to channel, ${what}: ${JSON.stringify(up.data)}`);
      }
    }
    assert.equal(await count(who.token), before, `${who.name}: a refused call leaves no chat behind`);
  }

  const again = await ok(d, ann.token, "chat.start", { kind: "chat", agentIds: [], personId: jon.personId, idempotencyKey: "gone-again" });
  assert.equal(again.thread.threadId, (old.data as { thread: { threadId: string } }).thread.threadId, "the chat they had still opens");
  assert.equal((await dm(ann.token, kim.personId)).status, 200, "somebody who is here is no trouble");
  await ok(d, d.token, "members.reactivate", { personId: jon.personId });
  assert.equal((await dm(d.token, jon.personId)).status, 200, "and once they are back, neither are they");
});

test("a project thread for chosen people, one of them gone, is refused and leaves no empty thread behind", { timeout: 110_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const [jon, sue, kim] = [await join(d, "jon"), await join(d, "sue"), await join(d, "kim")];
  const { projectId } = await ok(d, d.token, "projects.create", { type: "project", title: "Launch", idempotencyKey: "gone-project" });
  for (const p of [jon, sue, kim]) await ok(d, d.token, "projects.members.set", { projectId, principal: p.personId, role: "member", idempotencyKey: `gone-on-${p.personId}` });
  let n = 0;
  const start = (people: string[]) => api(d, d.token, "threads.start", { kind: "chat", projectId, agentIds: [], reach: "people", people, title: "A few of us", first: "Hello", idempotencyKey: `gone-few-${++n}` });
  // the main chat of the project is a channel, and is linked to the project a moment later
  const threads = () => d.db!.all("SELECT id, title FROM chat_thread WHERE projectId = ? AND kind = 'chat' AND deleted_at IS NULL ORDER BY id", projectId);

  const fine = await start([jon.personId, kim.personId]);
  assert.equal(fine.status, 200, JSON.stringify(fine.data));
  const before = threads();
  assert.ok(before.length > 0, "the thread just made is counted");
  await ok(d, d.token, "members.suspend", { personId: jon.personId, reason: "away" });
  await ok(d, d.token, "members.remove", { personId: sue.personId, plan: [] });
  for (const [what, people] of [["suspended", [jon.personId]], ["one here, one suspended", [kim.personId, jon.personId]], ["removed", [sue.personId]]] as const) {
    const r = await start([...people]);
    assert.notEqual(r.status, 200, `${what}: ${JSON.stringify(r.data)}`);
    assert.deepEqual(threads(), before, `${what}: no empty thread stays behind`);
  }
  assert.equal((await start([kim.personId])).status, 200, "without them it is made");
});
