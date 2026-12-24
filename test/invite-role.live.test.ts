// An invitation hands out no more than the person who made it could give by hand, on a real daemon through the product's own doors: asked when it is made, when it is accepted and at every retry.
// Somebody who may only invite people can not make an admin, nobody comes in with more than was offered, and owners and admins notice nothing.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { api, join, ok } from "./member-key-kit.ts";
import { clock, waitFor } from "./memory-live-kit.ts";
import { joinGuest, world } from "./guest-channel-kit.ts";

type Who = { personId: string; token: string };
let w: Awaited<ReturnType<typeof world>>;
let inviter: Who;
let sales = "";
let projectId = "";
let small = "";
let big = "";
let no = 0;

const subject = (id: string) => ({ kind: "person", id });
const role = async (name: string, permissions: (have: string[]) => string[], cloneFrom = "rol_member"): Promise<string> => {
  const made = (await w.o("access.roles.create", { name, cloneFrom })).role as { id: string; permissions: string[] };
  const next = permissions(made.permissions);
  const { previewHash } = await w.o("access.roles.preview", { roleId: made.id, permissions: next });
  await w.o("access.roles.apply", { roleId: made.id, permissions: next, previewHash });
  return made.id;
};
const swap = async (person: string, from: string, to: string) => {
  await w.o("access.roles.assign", { subject: subject(person), roleId: to });
  await w.o("access.roles.unassign", { subject: subject(person), roleId: from });
};
const holds = async (person: string): Promise<{ roles: string[]; groups: string[] }> => {
  const p = (await w.o("access.principals.get", { principal: subject(person) })).principal;
  return { roles: p.roles ?? [], groups: p.groups ?? [] };
};
const send = (token: string, input: Record<string, unknown>) =>
  api(w.d, token, "members.invites.create", { idempotencyKey: `inv-${++no}`, email: `p${no}@example.com`, ...input });
const invite = async (token: string, input: Record<string, unknown>): Promise<{ link: string; invite: { id: string } }> => {
  const r = await send(token, input);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};
const newAdmin = () => join(w.d, `boss${++no}`, `boss${no}@example.com`, "Admin");
const openSteps = async (person: string): Promise<string[]> =>
  (
    ((await w.o("members.joins.list", {})).joins as { personId: string; steps: { key: string }[] }[]).find(
      (j) => j.personId === person,
    )?.steps ?? []
  ).map((s) => s.key);

before(async () => {
  w = await world();
  const inviting = await role("Inviter", (have) => [...new Set([...have, "members.invite"])]);
  small = await role("Helper", (have) => have.slice(0, 1));
  big = await role("Member and more", (have) => [...new Set([...have, "members.invite"])]);
  inviter = await join(w.d, "ivo", "ivo@example.com");
  await swap(inviter.personId, "rol_member", inviting);
  sales = (await w.o("access.groups.create", { name: "Sales" })).group.id;
  projectId = (await w.o("projects.create", { type: "project", title: "Harbor" })).projectId;
});
after(async () => {
  await w?.stop();
});
// accepting is limited per minute, so every test starts in a new one
beforeEach(() => {
  clock.t += 61_000;
});

test("somebody who may only invite people can not offer an admin, a role of the company's own or a group; a Member and a Guest they can", async () => {
  assert.equal((await api(w.d, inviter.token, "access.roles.assign", { subject: subject(w.maya.personId), roleId: "rol_admin" })).status, 403);
  for (const offer of [{ role: "rol_admin" }, { role: "rol_developer" }, { role: small }, { role: "rol_member", groups: [sales] }, { role: "rol_guest", groups: [sales] }])
    assert.equal((await send(inviter.token, offer)).status, 403, JSON.stringify(offer));
  const mia = await joinGuest(w.d, (await invite(inviter.token, { role: "rol_member" })).link, "mia");
  assert.deepEqual((await holds(mia.personId)).roles, ["rol_member"]);
  assert.equal((await holds(mia.personId)).groups.includes("grp_everyone"), true);
  const gus = await joinGuest(w.d, (await invite(inviter.token, { role: "rol_guest" })).link, "gus");
  assert.deepEqual(await holds(gus.personId), { roles: ["rol_guest"], groups: [] });
});

test("the link people ask to join with follows the same rule, for who makes it and for who approves", async () => {
  assert.equal((await api(w.d, inviter.token, "members.join_link.create", { role: "rol_admin" })).status, 403);
  const link = (await w.o("members.join_link.create", { role: "rol_admin" })).link as { address: string };
  const code = decodeURIComponent(new URL(link.address).pathname.split("/").pop()!);
  const asked = await api(w.d, null, "members.join_link.request", { code, name: "Ann", email: "ann@example.com" });
  assert.equal(asked.status, 200, JSON.stringify(asked.data));
  const [request] = (await w.o("members.join_requests.list", { state: "waiting" })).requests as { id: string }[];
  assert.equal((await api(w.d, inviter.token, "members.join_requests.approve", { requestId: request!.id })).status, 403);
  const yes = await w.o("members.join_requests.approve", { requestId: request!.id });
  const ann = await joinGuest(w.d, yes.link, "ann");
  assert.deepEqual((await holds(ann.personId)).roles, ["rol_admin"], "an owner's yes still makes an admin");
});

test("owners and admins invite as before: any role, a group and a project they are in", async () => {
  const admin = await newAdmin();
  await w.o("projects.members.set", { projectId, principal: admin.personId, role: "member", idempotencyKey: `set-${++no}` });
  for (const [name, token] of [["olga", w.d.token], ["adam", admin.token]] as const) {
    const p = await joinGuest(w.d, (await invite(token, { role: "rol_admin", groups: [sales], projects: [projectId] })).link, name);
    const has = await holds(p.personId);
    assert.deepEqual(has.roles, ["rol_admin"]);
    assert.deepEqual([...has.groups].sort(), ["grp_everyone", sales].sort());
    assert.deepEqual(await openSteps(p.personId), []);
  }
  const hal = await joinGuest(w.d, (await invite(admin.token, { role: small })).link, "hal");
  assert.deepEqual((await holds(hal.personId)).roles, [small]);
});

test("an admin who is not in a project's closed chat brings nobody into it, by hand or by invitation", async () => {
  const admin = await newAdmin();
  const p = await joinGuest(w.d, (await invite(admin.token, { role: "rol_member", projects: [projectId] })).link, "ned");
  assert.deepEqual((await holds(p.personId)).roles, ["rol_member"], "the company, yes");
  assert.deepEqual(await openSteps(p.personId), [`project:${projectId}`], "the project, no, and an admin sees it");
  assert.equal((await api(w.d, admin.token, "projects.members.set", { projectId, principal: p.personId, role: "member", idempotencyKey: `set-${++no}` })).status, 403);
  await w.o("projects.members.set", { projectId, principal: p.personId, role: "member", idempotencyKey: `set-${++no}` });
  // the first look sees that somebody changed it, the next one that the person holds it
  for (let look = 0; look < 2; look++) await w.o("members.joins.retry", { personId: p.personId });
  assert.deepEqual(await openSteps(p.personId), [], "somebody who is in the chat can, and the open step closes");
});

test("an inviter who lost the right: Admin becomes a Member, and the group is not given, not by the owner's Retry either", async () => {
  const admin = await newAdmin();
  const inv = await invite(admin.token, { role: "rol_admin", groups: [sales] });
  await swap(admin.personId, "rol_admin", "rol_member");
  const p = await joinGuest(w.d, inv.link, "pia");
  assert.deepEqual(await holds(p.personId), { roles: ["rol_member"], groups: ["grp_everyone"] });
  await w.o("members.joins.retry", { personId: p.personId });
  assert.deepEqual(await holds(p.personId), { roles: ["rol_member"], groups: ["grp_everyone"] });
  assert.deepEqual(await openSteps(p.personId), [`group:${sales}`], "an admin sees what was not given");
  await w.o("access.groups.add_member", { groupId: sales, member: subject(p.personId) });
  await w.o("members.joins.retry", { personId: p.personId });
  await w.o("members.joins.retry", { personId: p.personId });
  assert.deepEqual(await openSteps(p.personId), [], "adding by hand closes it");
});

test("nobody comes in with more than was offered: a role smaller than Member becomes a Guest, with nothing the company gives everyone", async () => {
  const admin = await newAdmin();
  const guestCopy = await role("Visitor", (have) => have, "rol_guest");
  const offers = [
    ["rol_guest", "rol_guest"],
    [guestCopy, "rol_guest"],
    [small, "rol_guest"],
    [big, "rol_member"],
  ] as const;
  const links: { link: string }[] = [];
  for (const [offer] of offers) links.push(await invite(admin.token, { role: offer, channels: [w.pub.channelId] }));
  await swap(admin.personId, "rol_admin", "rol_member");
  for (const [i, [offer, gets]] of offers.entries()) {
    const p = await joinGuest(w.d, links[i]!.link, `few${i}`);
    assert.deepEqual(await holds(p.personId), { roles: [gets], groups: gets === "rol_guest" ? [] : ["grp_everyone"] }, `offered ${offer}`);
  }
});

test("a suspended inviter lends nothing, and an owner who gives the invitation more time does not lend theirs", async () => {
  const admin = await newAdmin();
  const inv = await invite(admin.token, { role: "rol_admin" });
  const other = await invite(admin.token, { role: "rol_admin" });
  await w.o("members.suspend", { personId: admin.personId });
  await w.o("members.invites.extend", { inviteId: inv.invite.id, expiresInDays: 30 });
  for (const [name, link] of [["sam", inv.link], ["sia", other.link]] as const)
    assert.deepEqual((await holds((await joinGuest(w.d, link, name)).personId)).roles, ["rol_member"]);
});

test("a group the inviter could not give is given by the server's own retry once they may again", async () => {
  const admin = await newAdmin();
  const inv = await invite(admin.token, { role: "rol_member", groups: [sales] });
  await swap(admin.personId, "rol_admin", "rol_member");
  const p = await joinGuest(w.d, inv.link, "tom");
  assert.equal((await holds(p.personId)).groups.includes(sales), false);
  await swap(admin.personId, "rol_member", "rol_admin");
  clock.t += 130_000;
  await waitFor(async () => ((await holds(p.personId)).groups.includes(sales) ? true : null), 40_000);
});
