// A project whose chat was erased for good gets one new chat: once, also when a try fails half way, and never while the project lies in the Trash.
import test from "node:test";
import assert from "node:assert/strict";
import { BOT, DANA, LEO, MAYA, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { mkProject } from "../fixtures/seed.ts";
import { finishNewChats, newChats, onChatErased } from "../handlers/rechat.ts";
import { membersRemove, membersSet, oneAtATime } from "../handlers/project.ts";
import { consumers, periodic } from "../impl.ts";
import { membersOf, projectBy, saveMember } from "../projections.ts";

type Made = { projectId: string; recordId: string; channelId?: string };
let n = 0;
const erase = (h: Harness, channelId: string, id = `evt_${++n}`): Promise<void> => {
  if (h.world.channels.get(channelId)?.visibility === "public") h.world.wasOpen.add(channelId);
  h.world.channels.delete(channelId);
  return onChatErased(h.ctx, { id, name: "channel.erased", payload: { channelId } });
};
const restore = (h: Harness, p: Made, id = `evt_${++n}`): Promise<void> =>
  onChatErased(h.ctx, { id, name: "record.restored", payload: { recordId: p.recordId, type: "project" } });
const chats = (h: Harness, p: Made) => [...h.world.channels.values()].filter((c) => c.recordId === p.recordId);
async function start(): Promise<{ h: Harness; p: Made; old: string }> {
  const h = harness();
  const p = (await mkProject(h, { members: [{ principal: BOT, role: "member" }] })) as Made;
  const old = projectBy(h.db, p.projectId)!.channelId!;
  h.clear();
  return { h, p, old };
}

test("the project gets one new chat for the people and agents on it, and its record names it", async () => {
  const { h, p, old } = await start();
  await erase(h, old);
  const [chat, ...more] = chats(h, p);
  assert.equal(more.length, 0);
  assert.notEqual(chat!.channelId, old);
  assert.equal(projectBy(h.db, p.projectId)!.channelId, chat!.channelId);
  assert.equal(projectBy(h.db, p.projectId)!.threadId, chat!.mainThreadId);
  assert.equal(h.world.records.get(p.recordId)!.fields["channel"], chat!.channelId);
  const asked = h.only("channels.create")[0]!.input as Record<string, unknown>;
  assert.equal(asked["visibility"], "invite");
  const members = membersOf(h.db, p.projectId);
  assert.deepEqual([asked["memberIds"], asked["agentIds"]], [undefined, undefined], "nobody is in it before the project knows it");
  assert.deepEqual([...h.world.channelPeople.get(chat!.channelId)!].sort(), [DANA, BOT].sort());
  assert.equal((h.only("channels.agents.add")[0]!.input as Record<string, unknown>)["mode"], "lead");
  const shared = h.world.grants.filter((g) => g.resource.id === chat!.channelId).map((g) => g.subject.id);
  assert.deepEqual(shared.sort(), members.map((m) => m.principal).sort());
});

for (const cap of ["channels.create", "access.share", "channels.members.add", "channels.agents.add", "records.update"])
  test(`a try that fails at ${cap} is made again and still ends with one chat`, async () => {
    const { h, p, old } = await start();
    h.world.down.add(cap);
    await assert.rejects(erase(h, old, "evt_same"));
    h.world.down.delete(cap);
    await erase(h, old, "evt_same");
    assert.equal(chats(h, p).length, 1);
    assert.equal(projectBy(h.db, p.projectId)!.channelId, chats(h, p)[0]!.channelId);
    assert.equal(h.world.records.get(p.recordId)!.fields["channel"], chats(h, p)[0]!.channelId);
  });

const open = (h: Harness, channelId: string): void => {
  h.world.channels.get(channelId)!.visibility = "public";
};

test("a chat everybody could read is followed by one everybody can read, and closing that one is remembered the next time", async () => {
  const { h, p, old } = await start();
  open(h, old);
  await erase(h, old);
  assert.equal(chats(h, p)[0]!.visibility, "public");
  h.world.channels.get(chats(h, p)[0]!.channelId)!.visibility = "invite";
  await erase(h, chats(h, p)[0]!.channelId);
  assert.equal(chats(h, p)[0]!.visibility, "invite");
});

test("nobody can say whether the old chat was open: no chat is made, and the next try gets it right", async () => {
  const { h, p, old } = await start();
  open(h, old);
  h.world.down.add("host.hook.call.chat.was_open");
  await assert.rejects(erase(h, old, "evt_same"));
  assert.equal(chats(h, p).length, 0);
  h.world.down.delete("host.hook.call.chat.was_open");
  await newChats(h.ctx, { ids: [old] });
  assert.equal(chats(h, p)[0]!.visibility, "public");
});

test("a chat lost in the Trash comes back as open or as closed as it was, each time anew", async () => {
  const { h, p, old } = await start();
  let last = old;
  for (const visibility of ["public", "invite", "public"]) {
    h.world.channels.get(last)!.visibility = visibility;
    const record = h.world.records.get(p.recordId)!;
    h.world.records.delete(p.recordId);
    await erase(h, last);
    h.world.records.set(p.recordId, record);
    await restore(h, p);
    assert.equal(chats(h, p)[0]!.visibility, visibility);
    last = projectBy(h.db, p.projectId)!.channelId!;
  }
});

test("the same event twice, or the chat of something else, makes nothing", async () => {
  const { h, p, old } = await start();
  await erase(h, old, "evt_twice");
  await erase(h, old, "evt_twice");
  await erase(h, "chn_other");
  assert.equal(h.only("channels.create").length, 1);
  assert.equal(chats(h, p).length, 1);
});

test("in the Trash it gets none; brought back it gets one, each time it lost its chat there", async () => {
  const { h, p, old } = await start();
  let last = old;
  for (const round of [1, 2]) {
    const record = h.world.records.get(p.recordId)!;
    h.world.records.delete(p.recordId);
    await erase(h, last);
    assert.equal(chats(h, p).length, 0, `round ${round}: none in the Trash`);
    h.world.records.set(p.recordId, record);
    await restore(h, p);
    assert.equal(chats(h, p).length, 1, `round ${round}: one when it is back`);
    const now = projectBy(h.db, p.projectId)!.channelId!;
    assert.notEqual(now, last);
    last = now;
  }
});

test("a project brought back with its chat still there keeps it", async () => {
  const { h, p, old } = await start();
  await restore(h, p);
  assert.equal(projectBy(h.db, p.projectId)!.channelId, old);
  assert.equal(h.only("channels.create").length, 0);
});

test("somebody who is gone from the company does not keep the others from their chat", async () => {
  const { h, p, old } = await start();
  saveMember(h.db, p.projectId, { ...membersOf(h.db, p.projectId)[0]!, principal: LEO, kind: "person", role: "member" });
  const share = h.world.handlers["access.share"]!;
  h.world.handlers["access.share"] = (i, o) => {
    if (i.subject.id === LEO) throw Object.assign(new Error("gone"), { error: { code: "validation.not_found" } });
    return share(i, o);
  };
  await erase(h, old);
  const chat = projectBy(h.db, p.projectId)!.channelId!;
  assert.notEqual(chat, old);
  assert.ok(h.world.grants.some((g) => g.resource.id === chat && g.subject.id === DANA));
  assert.equal(h.warned.filter((w) => w.includes("the new chat is not shared with them")).length, 1);
});

test("the erased chat of a task is forgotten, another task keeps its own", async () => {
  const { h, p } = await start();
  const [a, b] = [h.task(p, { title: "A", start: 1 }), h.task(p, { title: "B", start: 1 })];
  h.db.run("UPDATE projects_plan SET threadId = 'thr_a' WHERE taskId = ?", a);
  h.db.run("UPDATE projects_plan SET threadId = 'thr_b' WHERE taskId = ?", b);
  await onChatErased(h.ctx, { id: "evt_t", name: "thread.erased", payload: { threadId: "thr_a" } });
  const of = (id: string) => h.rows("SELECT threadId FROM projects_plan WHERE taskId = ?", id)[0]!["threadId"];
  assert.equal(of(a), null);
  assert.equal(of(b), "thr_b");
});

test("a try that failed is made good by the fresh start itself, with one chat, and a second asking changes nothing", async () => {
  const { h, p, old } = await start();
  h.world.down.add("access.share");
  await assert.rejects(erase(h, old));
  h.world.down.delete("access.share");
  for (const _ of [1, 2]) await newChats(h.ctx, { ids: ["thr_other", old] });
  assert.equal(chats(h, p).length, 1);
  assert.equal(projectBy(h.db, p.projectId)!.channelId, chats(h, p)[0]!.channelId);
});

test("with the project's chat go the chats of its tasks, and another project's tasks keep theirs", async () => {
  const { h, p, old } = await start();
  const other = (await mkProject(h, { title: "Other" })) as Made;
  const [a, b] = [h.task(p, { title: "A", start: 1 }), h.task(other, { title: "B", start: 1 })];
  h.db.run("UPDATE projects_plan SET threadId = 'thr_a' WHERE taskId = ?", a);
  h.db.run("UPDATE projects_plan SET threadId = 'thr_b' WHERE taskId = ?", b);
  h.world.channels.delete(old);
  await newChats(h.ctx, { ids: [old] });
  const of = (id: string) => h.rows("SELECT threadId FROM projects_plan WHERE taskId = ?", id)[0]!["threadId"];
  assert.deepEqual([of(a), of(b)], [null, "thr_b"]);
});

/** The first try stops right after the chat was made, before the project knows it. */
async function halfMade(): Promise<{ h: Harness; p: Made; old: string }> {
  const { h, p, old } = await start();
  saveMember(h.db, p.projectId, { ...membersOf(h.db, p.projectId)[0]!, principal: LEO, kind: "person", role: "member" });
  const make = h.world.handlers["channels.create"]!;
  h.world.handlers["channels.create"] = (i, o) => {
    make(i, o);
    throw new Error("the server stopped");
  };
  await assert.rejects(erase(h, old, "evt_half"));
  h.world.handlers["channels.create"] = make;
  assert.equal(chats(h, p).length, 1);
  return { h, p, old };
}
const inChat = (h: Harness, p: Made) => [...h.world.channelPeople.get(chats(h, p)[0]!.channelId)!].sort();

test("somebody who leaves the project while its chat is half made was never in it, and the others get in", async () => {
  const { h, p, old } = await halfMade();
  assert.deepEqual(inChat(h, p), []);
  h.db.run("DELETE FROM projects_member WHERE projectId = ? AND principal = ?", p.projectId, LEO);
  await newChats(h.ctx, { ids: [old] });
  assert.equal(chats(h, p).length, 1);
  assert.equal(projectBy(h.db, p.projectId)!.channelId, chats(h, p)[0]!.channelId);
  assert.deepEqual(inChat(h, p), [DANA, BOT].sort());
});

test("a project that gets a new name or a new folder while its chat is half made still gets that chat, with its new name", async () => {
  const { h, p, old } = await halfMade();
  h.world.records.get(p.recordId)!.fields["title"] = "After";
  h.db.run("UPDATE projects_project SET folderId = 'fld_other' WHERE projectId = ?", p.projectId);
  await newChats(h.ctx, { ids: [old] });
  assert.deepEqual(chats(h, p).map((c) => c.name), ["After"]);
  assert.equal(projectBy(h.db, p.projectId)!.channelId, chats(h, p)[0]!.channelId);
});

test("a project that goes to the Trash while its chat is half made holds nothing up, and gets that chat when it is back", async () => {
  const { h, p, old } = await halfMade();
  const record = h.world.records.get(p.recordId)!;
  h.world.records.delete(p.recordId);
  await newChats(h.ctx, { ids: [old] });
  h.world.records.set(p.recordId, record);
  await restore(h, p);
  assert.equal(chats(h, p).length, 1);
  assert.equal(projectBy(h.db, p.projectId)!.channelId, chats(h, p)[0]!.channelId);
  assert.deepEqual(inChat(h, p), [BOT, DANA, LEO].sort());
});

test("a new chat that is erased before everybody is in is followed by another one", async () => {
  const { h, p, old } = await start();
  h.world.down.add("channels.members.add");
  await assert.rejects(erase(h, old));
  h.world.down.delete("channels.members.add");
  const half = chats(h, p)[0]!.channelId;
  await erase(h, half);
  assert.notEqual(chats(h, p)[0]!.channelId, half);
  assert.equal(projectBy(h.db, p.projectId)!.channelId, chats(h, p)[0]!.channelId);
});

for (const cap of ["channels.create", "access.share", "channels.members.add", "channels.agents.add", "records.update"])
  test(`a new chat that stopped at ${cap} is finished later by itself, without another word about the old one`, async () => {
    const { h, p, old } = await start();
    h.world.down.add(cap);
    await assert.rejects(erase(h, old));
    await finishNewChats(h.ctx);
    assert.equal(h.warned.filter((w) => w.includes("could not be finished yet")).length, 1, "still down: said, not thrown");
    h.world.down.delete(cap);
    for (const _ of [1, 2]) await finishNewChats(h.ctx);
    assert.equal(chats(h, p).length, 1);
    assert.equal(projectBy(h.db, p.projectId)!.channelId, chats(h, p)[0]!.channelId);
    assert.deepEqual(inChat(h, p), [BOT, DANA].sort());
    assert.equal(h.rows("SELECT 1 FROM projects_new_chat").length, 0);
  });

test("one new chat that keeps failing does not keep another project from its own", async () => {
  const { h, p, old } = await start();
  const other = (await mkProject(h, { title: "Other" })) as Made;
  const lost = projectBy(h.db, other.projectId)!.channelId!;
  h.world.down.add("access.share");
  for (const id of [old, lost]) await assert.rejects(erase(h, id));
  h.world.down.delete("access.share");
  const share = h.world.handlers["access.share"]!;
  const stuck = chats(h, p)[0]!.channelId;
  h.world.handlers["access.share"] = (i, o) => {
    if (i.resource.id === stuck) throw new Error("still down");
    return share(i, o);
  };
  await finishNewChats(h.ctx);
  assert.deepEqual(h.rows("SELECT projectId FROM projects_new_chat").map((r) => r["projectId"]), [p.projectId]);
  assert.ok(inChat(h, other).includes(DANA));
});

test("a project in the Trash with a half made chat is left alone, quietly, until it is back", async () => {
  const { h, p } = await halfMade();
  const record = h.world.records.get(p.recordId)!;
  h.world.records.delete(p.recordId);
  await finishNewChats(h.ctx);
  assert.deepEqual(h.warned.filter((w) => w.includes("could not be finished yet")), []);
  assert.deepEqual(inChat(h, p), []);
  h.world.records.set(p.recordId, record);
  await finishNewChats(h.ctx);
  assert.deepEqual(inChat(h, p), [BOT, DANA, LEO].sort());
});

test("two projects of one name both get their chat", async () => {
  const { h, p, old } = await start();
  const other = (await mkProject(h, { title: "Other" })) as Made;
  const lost = projectBy(h.db, other.projectId)!.channelId!;
  h.world.records.get(other.recordId)!.fields["title"] = h.world.records.get(p.recordId)!.fields["title"];
  h.world.channels.delete(lost);
  await erase(h, old);
  await erase(h, lost);
  const names = [p, other].map((m) => chats(h, m)[0]!.name);
  assert.equal(names[1], `${names[0]} ${other.recordId.slice(-4)}`);
});

for (const cap of ["host.hook.call.chat.was_open", "channels.create"])
  test(`people taken off or added while the new chat is made (${cap}) are out of it or in it, as they were told`, async () => {
    const h = harness();
    const people = [BOT, MAYA].map((principal) => ({ principal, role: "member" }));
    const p = (await mkProject(h, { members: people })) as Made;
    const old = projectBy(h.db, p.projectId)!.channelId!;
    const was = h.world.handlers[cap]!;
    let meanwhile: Promise<unknown> | undefined;
    h.world.handlers[cap] = async (input, opts) => {
      meanwhile ??= Promise.all([
        ...[BOT, MAYA].map((principal) => membersRemove(h.ctx, { projectId: p.projectId, principal })),
        membersSet(h.ctx, { projectId: p.projectId, principal: LEO, role: "member" }),
      ]);
      return was(input, opts);
    };
    await erase(h, old);
    await meanwhile;
    const now = projectBy(h.db, p.projectId)!.channelId!;
    assert.notEqual(now, old);
    assert.deepEqual([...h.world.channelPeople.get(now)!].sort(), [DANA, LEO].sort());
    const holds = h.world.grants.filter((g) => g.resource.id === now).map((g) => g.subject.id);
    assert.deepEqual(holds.sort(), [DANA, LEO].sort());
  });

/** Refuses one person with a code that is used for many other things too. */
function shareFailsFor(h: Harness, who: string, code: string): () => void {
  const share = h.world.handlers["access.share"]!;
  h.world.handlers["access.share"] = (i, o) => {
    if (i.subject.id === who) throw Object.assign(new Error(code), { error: { code, message: "no" } });
    return share(i, o);
  };
  return () => void (h.world.handlers["access.share"] = share);
}

test("somebody who left the company while the chat is half made gets nothing, the others get in, and it is finished", async () => {
  const { h, p } = await halfMade();
  const first = membersOf(h.db, p.projectId)[0]!.principal;
  h.world.unknown.add(first);
  shareFailsFor(h, first, "validation.precondition_failed");
  await finishNewChats(h.ctx);
  assert.deepEqual(inChat(h, p), [BOT, DANA, LEO].filter((x) => x !== first).sort());
  assert.equal(h.rows("SELECT 1 FROM projects_new_chat").length, 0);
});

test("somebody who left the company keeps no permission on the new chat, also when only their seat is refused", async () => {
  const { h, p } = await halfMade();
  h.world.unknown.add(LEO);
  // as on a real server: sharing with somebody who left goes through, and the chat then does not take them
  const add = h.world.handlers["channels.members.add"]!;
  h.world.handlers["channels.members.add"] = (i, o) => {
    if (i.personIds.includes(LEO)) throw Object.assign(new Error("no"), { error: { code: "validation.precondition_failed", message: "no" } });
    return add(i, o);
  };
  await finishNewChats(h.ctx);
  const now = projectBy(h.db, p.projectId)!.channelId;
  assert.deepEqual(h.world.grants.filter((g) => g.resource.id === now && g.subject.id === LEO), []);
  assert.deepEqual(inChat(h, p), [BOT, DANA].sort());
  assert.equal(h.rows("SELECT 1 FROM projects_new_chat").length, 0);
});

test("the same refusal for somebody who is still in the company is not taken for gone: the others get in, and it is tried again", async () => {
  const { h, p } = await halfMade();
  const first = membersOf(h.db, p.projectId)[0]!.principal;
  const mend = shareFailsFor(h, first, "validation.precondition_failed");
  await finishNewChats(h.ctx);
  assert.deepEqual(inChat(h, p), [BOT, DANA, LEO].filter((x) => x !== first).sort());
  assert.equal(h.rows("SELECT 1 FROM projects_new_chat").length, 1);
  mend();
  await finishNewChats(h.ctx);
  assert.deepEqual(inChat(h, p), [BOT, DANA, LEO].sort());
  assert.equal(h.rows("SELECT 1 FROM projects_new_chat").length, 0);
});

test("the server's own clock finishes a half made chat", async () => {
  const { h, p } = await halfMade();
  await periodic["projects.finish_begun"].run(h.ctx as never);
  assert.deepEqual(inChat(h, p), [BOT, DANA, LEO].sort());
});

test("finishing waits in line: somebody taken off the project meanwhile is not let in again", async () => {
  const { h, p } = await halfMade();
  let go = (): void => {};
  const held = new Promise<void>((r) => (go = r));
  const before = oneAtATime(h.ctx, p.projectId, async () => {
    await held;
    h.db.run("DELETE FROM projects_member WHERE projectId = ? AND principal = ?", p.projectId, LEO);
  });
  const later = finishNewChats(h.ctx);
  for (let i = 0; i < 50; i++) await Promise.resolve();
  assert.deepEqual(inChat(h, p), [], "nothing happens beside the other job");
  go();
  await Promise.all([before, later]);
  assert.deepEqual(inChat(h, p), [BOT, DANA].sort());
});

test("an agent that is going (in the Trash or being erased) gets no seat in the new chat, and the next one leads", async () => {
  const { h, p, old } = await start();
  saveMember(h.db, p.projectId, { ...membersOf(h.db, p.projectId)[0]!, principal: "agt_second", kind: "agent", role: "member", since: Number.MAX_SAFE_INTEGER });
  h.world.trashed.push(BOT);
  await erase(h, old);
  const added = h.only("channels.agents.add").map((c) => c.input as Record<string, unknown>);
  assert.deepEqual(added.map((i) => [i["agentId"], i["mode"]]), [["agt_second", "lead"]]);
});

test("an agent that goes between the look and the seat is taken out again", async () => {
  const { h, p, old } = await start();
  const add = h.world.handlers["channels.agents.add"]!;
  h.world.handlers["channels.agents.add"] = (i, o) => {
    const out = add(i, o);
    h.world.trashed.push(BOT);
    return out;
  };
  await erase(h, old);
  const channelId = chats(h, p)[0]!.channelId;
  assert.deepEqual(h.only("channels.agents.remove").map((c) => c.input), [{ channelId, agentId: BOT }]);
});

test("an agent that went while it was seated is still taken out when the taking out failed the first time", async () => {
  const { h, p, old } = await start();
  const add = h.world.handlers["channels.agents.add"]!;
  h.world.handlers["channels.agents.add"] = (i, o) => {
    const out = add(i, o);
    h.world.trashed.push(BOT);
    return out;
  };
  const remove = h.world.handlers["channels.agents.remove"]!;
  let failed = false;
  h.world.handlers["channels.agents.remove"] = (i, o) => {
    if (!failed) {
      failed = true;
      throw new Error("not now");
    }
    return remove(i, o);
  };
  await assert.rejects(erase(h, old));
  await erase(h, old);
  assert.equal(inChat(h, p).includes(BOT), false);
});

const comesBack = async (h: Harness): Promise<Array<[unknown, unknown]>> => {
  h.world.trashed.splice(0);
  h.clear();
  await consumers["projects.agent_back"].run(h.ctx as never, { payload: { agentId: BOT } });
  return h.only("channels.agents.add").map((c) => c.input as Record<string, unknown>).map((i) => [i["agentId"], i["mode"]]);
};

test("an agent that was in the Trash when the chat was made gets its seat when it comes back, once, and leads when nobody else does", async () => {
  const { h, p, old } = await start();
  h.world.trashed.push(BOT);
  await erase(h, old);
  assert.deepEqual(await comesBack(h), [[BOT, "lead"]]);
  assert.deepEqual(await comesBack(h), []);
});

test("back in a chat that another agent leads, it listens", async () => {
  const { h, p, old } = await start();
  h.world.trashed.push(BOT);
  await erase(h, old);
  const get = h.world.handlers["channels.get"]!;
  h.world.handlers["channels.get"] = (i, o) => ({ channel: { ...(get(i, o) as { channel: object }).channel, agents: [{ agentId: "agt_second", mode: "lead" }] } });
  assert.deepEqual(await comesBack(h), [[BOT, "listen"]]);
});

test("an agent taken off the project while it lay in the Trash gets no seat when it comes back", async () => {
  const { h, p, old } = await start();
  h.world.trashed.push(BOT);
  await erase(h, old);
  h.db.run("DELETE FROM projects_member WHERE projectId = ? AND principal = ?", p.projectId, BOT);
  assert.deepEqual(await comesBack(h), []);
});
