// An invitation opens a closed channel only while the person who made it is in that channel and manages it, on a real daemon through the product's own doors: asked when it is made and when it is accepted.
// An admin outside the channel, a member who may not add people and an inviter who was taken out let nobody in; the people who run the channel notice nothing.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { api, join, ok } from "./member-key-kit.ts";
import { clock, waitFor } from "./memory-live-kit.ts";
import { joinGuest, world } from "./guest-channel-kit.ts";

type Who = { personId: string; token: string };
type Room = { channelId: string; mainThreadId: string };
let w: Awaited<ReturnType<typeof world>>;
let ownerId = "";
let inviting = "";
let no = 0;

const subject = (id: string) => ({ kind: "person", id });
const send = (token: string, channelId: string, role = "rol_member") =>
  api(w.d, token, "members.invites.create", { idempotencyKey: `inv-${++no}`, email: `p${no}@example.com`, role, channels: [channelId] });
const accept = (link: string) => joinGuest(w.d, link, `p${++no}x`);
const put = (token: string, c: Room, person: string) =>
  api(w.d, token, "channels.members.add", { channelId: c.channelId, personIds: [person], idempotencyKey: `put-${++no}` });
const takeOut = (c: Room, person: string) => w.o("channels.members.remove", { channelId: c.channelId, personId: person });
const reads = async (who: Who, c: Room): Promise<boolean> => {
  const said = `word-${++no}`;
  await w.say(c, said);
  const r = await api(w.d, who.token, "chat.messages.list", { threadId: c.mainThreadId });
  return r.status === 200 && JSON.stringify(r.data).includes(said);
};
const openSteps = async (person: string): Promise<string[]> =>
  (
    ((await w.o("members.joins.list", {})).joins as { personId: string; steps: { key: string }[] }[]).find(
      (j) => j.personId === person,
    )?.steps ?? []
  ).map((s) => s.key);
/** The join has run: its channel step is open, and the newcomer reads nothing. */
const keptOut = async (who: Who, c: Room) => {
  await waitFor(async () => ((await openSteps(who.personId)).includes(`channel:${c.channelId}`) ? true : null), 20_000);
  assert.equal(await reads(who, c), false);
  const list = (await w.o("channels.get", { channelId: c.channelId })).channel.members as { id: string }[];
  assert.equal(list.some((m) => m.id === who.personId), false);
};
/** Naming this channel in an invitation answers word for word as one that does not exist. */
const notThere = async (token: string, channelId: string) => {
  const said = async (id: string) => {
    const r = await send(token, id);
    const { traceId, ...error } = r.data.error;
    assert.ok(traceId);
    return { status: r.status, error };
  };
  const shut = await said(channelId);
  assert.equal(shut.status, 404);
  assert.deepEqual(shut, await said("chn_doesnotexist"));
};
const letIn = async (who: Who, c: Room) => {
  await waitFor(async () => ((await reads(who, c)) ? true : null), 20_000);
  assert.deepEqual(await openSteps(who.personId), []);
};
/** A closed channel somebody made themselves, with the owner in it. */
const roomOf = async (who: Who): Promise<Room> => {
  const c = (await ok(w.d, who.token, "channels.create", { name: `room-${++no}`, visibility: "invite", memberIds: [ownerId], agentIds: [] }))
    .channel as Room;
  await ok(w.d, who.token, "channels.members.add", { channelId: c.channelId, personIds: [ownerId] });
  return c;
};
const person = (role?: string) => join(w.d, `u${++no}`, `u${no}@example.com`, ...(role ? ([role] as const) : []));
const recruiter = async (): Promise<Who> => {
  const p = await person();
  await w.o("access.roles.assign", { subject: subject(p.personId), roleId: inviting });
  await w.o("access.roles.unassign", { subject: subject(p.personId), roleId: "rol_member" });
  return p;
};

before(async () => {
  w = await world();
  ownerId = ((await w.o("channels.get", { channelId: w.priv.channelId })).channel.members as { id: string }[]).find((m) => m.id.startsWith("usr_"))!.id;
  const made = (await w.o("access.roles.create", { name: "Recruiter", cloneFrom: "rol_member" })).role as { id: string; permissions: string[] };
  const permissions = [...new Set([...made.permissions, "members.invite"])];
  const { previewHash } = await w.o("access.roles.preview", { roleId: made.id, permissions });
  await w.o("access.roles.apply", { roleId: made.id, permissions, previewHash });
  inviting = made.id;
});
after(async () => {
  await w?.stop();
});
// accepting is limited per minute, so every test starts in a new one
beforeEach(() => {
  clock.t += 61_000;
});

test("the owner of a closed channel invites a member and a guest into it", async () => {
  for (const role of ["rol_member", "rol_guest"]) {
    const r = await send(w.d.token, w.priv.channelId, role);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const p = await accept(r.data.link);
    if (role === "rol_member") await letIn(p, w.priv);
    else await waitFor(async () => (((await w.o("channels.get", { channelId: w.priv.channelId })).channel.members as { id: string }[]).some((m) => m.id === p.personId) ? true : null), 20_000);
  }
});

test("an admin outside a closed channel can not name it in an invitation, and learns nothing from the answer", async () => {
  const admin = await person("Admin");
  const by = await put(admin.token, w.priv, w.maya.personId);
  assert.equal(by.status, 404, "by hand they can not either");
  await notThere(admin.token, w.priv.channelId);
  assert.equal((await send(admin.token, w.pub.channelId)).status, 200, "a public channel they manage");
});

test("somebody in the channel who may not add people there can not invite into it", async () => {
  const rec = await recruiter();
  assert.equal((await put(w.d.token, w.priv, rec.personId)).status, 200);
  assert.equal((await put(rec.token, w.priv, w.maya.personId)).status, 403, "by hand they can not either");
  for (const role of ["rol_member", "rol_guest"]) assert.equal((await send(rec.token, w.priv.channelId, role)).status, 403, role);
});

test("an inviter taken out of the channel before the invitation is accepted lets nobody in, also when they made the channel", async () => {
  const rec = await recruiter();
  const c = await roomOf(rec);
  const r = await send(rec.token, c.channelId);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const early = await send(rec.token, c.channelId);
  await letIn(await accept(early.data.link), c);
  await takeOut(c, rec.personId);
  await keptOut(await accept(r.data.link), c);
  await notThere(rec.token, c.channelId);
});

test("a guest invited from inside the chat stays out when their inviter was taken out; until then it works, at the level said", async () => {
  const maker = await person();
  const c = await roomOf(maker);
  const guest = async (level: string) =>
    (await ok(w.d, maker.token, "threads.invite_guest", { threadId: c.mainThreadId, email: `g${++no}@example.com`, level })).link as string;
  const first = await guest("view");
  const second = await guest("reply");
  const ann = await accept(first);
  await letIn(ann, c);
  const post = await api(w.d, ann.token, "chat.post", { threadId: c.mainThreadId, body: "hello", idempotencyKey: `post-${++no}` });
  assert.notEqual(post.status, 200, "a guest who may only read does not write");
  await takeOut(c, maker.personId);
  const bob = await accept(second);
  await keptOut(bob, c);
  assert.ok((await openSteps(bob.personId)).some((k) => k.startsWith("grant:channel:")), "and gets no access left over");
});
