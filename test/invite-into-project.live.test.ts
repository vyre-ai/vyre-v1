// Somebody invited straight into a project lands in it, on a real daemon through the product's own invite and accept doors. The person who invited adds them, with the rights they hold at that moment:
// a colleague becomes a Member, a guest a Guest who gets nothing else, and an inviter who may no longer add people gives nothing, however often it is tried.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { api, join, ok } from "./member-key-kit.ts";
import { clock, waitFor } from "./memory-live-kit.ts";
import { joinGuest, world } from "./guest-channel-kit.ts";

type Joins = { joins: { personId: string; steps: { key: string; error: string }[] }[] };
let w: Awaited<ReturnType<typeof world>>;
let projectId = "";
let other = "";
let adminNo = 0;

before(async () => {
  w = await world();
  projectId = (await w.o("projects.create", { type: "project", title: "Harbor" })).projectId;
  other = (await w.o("projects.create", { type: "project", title: "Lighthouse" })).projectId;
  clock.t += 5_000;
});
after(async () => {
  await w?.stop();
});
// accepting is limited per minute, so every test starts in a new one
beforeEach(() => {
  clock.t += 61_000;
});

const roleIn = async (project: string, person: string): Promise<string | undefined> =>
  ((await w.o("projects.members.list", { projectId: project })).members as { principal: string; role: string }[]).find(
    (m) => m.principal === person,
  )?.role;
const invite = async (token: string, role: string, name: string, projects = [projectId]) =>
  (await ok(w.d, token, "members.invites.create", { role, projects, email: `${name}@example.com` })) as {
    link: string;
    invite: { id: string };
  };
const openSteps = async (person: string) =>
  ((await w.o("members.joins.list", {})) as Joins).joins.find((j) => j.personId === person)?.steps ?? [];
const opens = async (token: string, project: string) =>
  (await api(w.d, token, "projects.get", { projectId: project })).status === 200;
/** An admin who invites and is in the project, because its chat is closed to an admin from outside; what happens to them before the invite is accepted is up to the test. */
const newAdmin = async () => {
  const admin = await join(w.d, `admin${++adminNo}`, `admin${adminNo}@example.com`, "Admin");
  await w.o("projects.members.set", { projectId, principal: admin.personId, role: "member" });
  return admin;
};
const demote = async (person: string) => {
  const subject = { kind: "person", id: person };
  await w.o("access.roles.assign", { subject, roleId: "rol_member" });
  await w.o("access.roles.unassign", { subject, roleId: "rol_admin" });
};

test("a colleague invited into a project is a Member of it, and of no other", async () => {
  const inv = await invite(w.d.token, "rol_member", "cole");
  const cole = await joinGuest(w.d, inv.link, "cole");
  assert.equal(await roleIn(projectId, cole.personId), "member");
  assert.equal(await opens(cole.token, projectId), true);
  assert.equal(await roleIn(other, cole.personId), undefined);
  assert.deepEqual(await openSteps(cole.personId), []);
  const list = (await api(w.d, cole.token, "projects.members.set", {
    projectId,
    principal: w.maya.personId,
    role: "lead",
    idempotencyKey: "cole-1",
  })) as { status: number };
  assert.notEqual(list.status, 200, "a Member does not manage the project");
});

test("a guest invited into a project is a Guest of it and gets nothing the company gives everyone", async () => {
  const inv = await invite(w.d.token, "rol_guest", "gwen");
  const gwen = await joinGuest(w.d, inv.link, "gwen");
  assert.equal(await roleIn(projectId, gwen.personId), "guest");
  assert.equal(await opens(gwen.token, projectId), true);
  assert.equal(await opens(gwen.token, other), false);
  assert.deepEqual(await openSteps(gwen.personId), []);
  const p = (await w.o("access.principals.get", { principal: { kind: "person", id: gwen.personId } })).principal;
  assert.equal((p.groups ?? []).includes("grp_everyone"), false);
  for (const c of [w.pub, w.priv, w.other])
    assert.notEqual((await api(w.d, gwen.token, "channels.get", { channelId: c.channelId })).status, 200);
});

test("somebody taken out of the project does not come back with the used link or with a retry", async () => {
  const inv = await invite(w.d.token, "rol_member", "otto");
  const otto = await joinGuest(w.d, inv.link, "otto");
  await w.o("projects.members.remove", { projectId, principal: otto.personId });
  await assert.rejects(() => joinGuest(w.d, inv.link, "otto2"));
  await w.o("members.joins.retry", { personId: otto.personId });
  assert.equal(await roleIn(projectId, otto.personId), undefined);
});

test("an inviter who is no admin any more gives nothing; a retry by the owner does not lend them rights; adding by hand closes it", async () => {
  const admin = await newAdmin();
  const inv = await invite(admin.token, "rol_member", "nora");
  await demote(admin.personId);
  const nora = await joinGuest(w.d, inv.link, "nora");
  assert.equal(await roleIn(projectId, nora.personId), undefined);
  await w.o("members.joins.retry", { personId: nora.personId });
  assert.equal(await roleIn(projectId, nora.personId), undefined);
  const [step] = await openSteps(nora.personId);
  assert.equal(step?.key, `project:${projectId}`);
  assert.match(step!.error, /cannot add people to this project/);
  await w.o("projects.members.set", { projectId, principal: nora.personId, role: "reviewer" });
  // the first look sees that somebody settled it by hand, the next one closes it
  await w.o("members.joins.retry", { personId: nora.personId });
  await w.o("members.joins.retry", { personId: nora.personId });
  assert.equal(await roleIn(projectId, nora.personId), "reviewer", "the role given by hand stays");
  assert.deepEqual(await openSteps(nora.personId), []);
});

test("somebody added by hand and taken out again does not come back when the inviter gets their rights back", async () => {
  const admin = await newAdmin();
  const inv = await invite(admin.token, "rol_member", "nils");
  await demote(admin.personId);
  const nils = await joinGuest(w.d, inv.link, "nils");
  await w.o("projects.members.set", { projectId, principal: nils.personId, role: "member" });
  await w.o("projects.members.remove", { projectId, principal: nils.personId });
  await waitFor(async () => (/changed this/.test((await openSteps(nils.personId))[0]?.error ?? "") ? true : null), 20_000);
  await w.o("access.roles.assign", { subject: { kind: "person", id: admin.personId }, roleId: "rol_admin" });
  await w.o("members.joins.retry", { personId: nils.personId });
  assert.equal(await roleIn(projectId, nils.personId), undefined);
});

test("an admin who is not in the project's closed chat brings nobody into it with an invitation", async () => {
  const admin = await join(w.d, `admin${++adminNo}`, `admin${adminNo}@example.com`, "Admin");
  const inv = await invite(admin.token, "rol_member", "ines");
  const ines = await joinGuest(w.d, inv.link, "ines");
  assert.equal(await roleIn(projectId, ines.personId), undefined);
  assert.match((await openSteps(ines.personId))[0]?.error ?? "", /cannot add people to this project/);
});

test("an inviter who is suspended before it is accepted gives nothing", async () => {
  const admin = await newAdmin();
  const inv = await invite(admin.token, "rol_member", "sven");
  await w.o("members.suspend", { personId: admin.personId });
  const sven = await joinGuest(w.d, inv.link, "sven");
  assert.equal(await roleIn(projectId, sven.personId), undefined);
});

test("the retry the server makes by itself also acts as the inviter: it works once they may again", async () => {
  const admin = await newAdmin();
  const inv = await invite(admin.token, "rol_member", "rita");
  await demote(admin.personId);
  const rita = await joinGuest(w.d, inv.link, "rita");
  assert.equal(await roleIn(projectId, rita.personId), undefined);
  await w.o("access.roles.assign", { subject: { kind: "person", id: admin.personId }, roleId: "rol_admin" });
  clock.t += 130_000;
  await waitFor(async () => ((await roleIn(projectId, rita.personId)) === "member" ? true : null), 40_000);
});

test("a project that does not exist gives nothing, and the person still joins", async () => {
  const inv = await invite(w.d.token, "rol_member", "zoe", ["prj_00000000000000000000000000"]);
  const zoe = await joinGuest(w.d, inv.link, "zoe");
  assert.equal((await openSteps(zoe.personId)).length, 1);
});
