// Who is told what about "hide passwords from the AI" (guard, 31 Dec): a guest is told the truth about their own words, and a project's Guest does not change it.
import test from "node:test";
import assert from "node:assert/strict";
import { joinGuest } from "./guest-channel-kit.ts";
import { ok, pumped } from "./support/model-space.ts";
import { world } from "./support/own-chat-world.ts";
import { as } from "./support/people.ts";

const SWITCH = "privacy.hide_confidential";

test("a guest is told what is true: hidden, turned off for this chat, locked on, or off for everyone", { timeout: 600_000 }, world(async ({ d, call, channel }) => {
  await call("settings.set_space", { key: SWITCH, value: true });
  const partners = await channel("partners");
  const threadId: string = partners.mainThreadId;
  const inv = await call("threads.invite_guest", { threadId, email: "gwen@example.com", level: "reply" });
  const guest = await joinGuest(d, inv.link, "gwen", "Gwen");
  await pumped(d, "guest in", async () => ((await as(d, guest.token)("channels.get", { channelId: partners.channelId })).status === 200 ? "in" : null));
  const told = async (): Promise<string> => {
    const state = JSON.stringify(await as(d, guest.token)("threads.hiding", { threadId }));
    const row = JSON.stringify(await as(d, guest.token)("threads.get", { threadId }));
    return [/"hides":(true|false)/.exec(state)?.[1], /"locked":(true|false)/.exec(state)?.[1], row.includes(`"hidingOff":true`)].join(" ");
  };
  assert.equal(await told(), "true false false", "hidden");
  assert.notEqual((await as(d, guest.token)("threads.hiding_set", { threadId, off: true })).status, 200, "a guest never turns it off");
  await call("threads.hiding_set", { threadId, off: true });
  assert.equal(await told(), "false false true", "turned off here: the guest is told, on the chat too");
  await call("settings.floor_set", { key: SWITCH, floor: true });
  assert.equal(await told(), "true true false", "the owner locked it on");
  await call("settings.floor_set", { key: SWITCH, floor: false });
  await call("settings.set_space", { key: SWITCH, value: false });
  assert.equal(await told(), "false false false", "off for the whole company: not told it is hidden");
}));

test("a project\x27s Guest reads whether passwords are hidden and cannot turn it off; a member can", { timeout: 600_000 }, world(async ({ d, noah, call, hand }) => {
  await call("settings.set_space", { key: SWITCH, value: true });
  const projectId: string = /prj_[a-z0-9_]+/.exec(JSON.stringify(await call("projects.create", { title: "Fox", type: "project" })))![0];
  await call("projects.members.set", { projectId, principal: noah.id, role: "guest" });
  const threadId: string = (await call("threads.start", { kind: "chat", agentIds: [hand], projectId })).thread.threadId;
  await call("threads.members.add", { threadId, personId: noah.id });
  const asNoah = as(d, noah.token);
  assert.notEqual((await asNoah("threads.hiding_set", { threadId, off: true })).status, 200, "a project Guest");
  assert.match(JSON.stringify(await asNoah("threads.hiding", { threadId })), /"mayTurn":false/);
  await call("projects.members.set", { projectId, principal: noah.id, role: "member" });
  await pumped(d, "noah is a member", async () => ((await asNoah("threads.hiding_set", { threadId, off: true })).status === 200 ? "yes" : null));
  await ok(d, noah.token, "threads.hiding" as never, { threadId } as never);
}));

test("Guest through a group on the project: cannot turn hiding off either", { timeout: 600_000 }, world(async ({ d, noah, call, hand }) => {
  await call("settings.set_space", { key: SWITCH, value: true });
  const projectId: string = /prj_[a-z0-9_]+/.exec(JSON.stringify(await call("projects.create", { title: "Fox", type: "project" })))![0];
  const grp = (await call("access.groups.create", { name: "Outside helpers", idempotencyKey: "hg-g1" })) as { group: { id: string } };
  await call("access.groups.add_member", { groupId: grp.group.id, member: { kind: "person", id: noah.id } });
  await call("projects.members.set", { projectId, principal: grp.group.id, role: "guest" });
  const threadId: string = (await call("threads.start", { kind: "chat", agentIds: [hand], projectId })).thread.threadId;
  await call("threads.members.add", { threadId, personId: noah.id });
  const asNoah = as(d, noah.token);
  assert.match(JSON.stringify(await asNoah("threads.hiding", { threadId })), /"mayTurn":false/);
  assert.notEqual((await asNoah("threads.hiding_set", { threadId, off: true })).status, 200, "a Guest through a group");
  // the control: out of the group again, the same person may
  await call("access.groups.remove_member", { groupId: grp.group.id, member: { kind: "person", id: noah.id } });
  await pumped(d, "noah left the group", async () => ((await asNoah("threads.hiding_set", { threadId, off: true })).status === 200 ? "yes" : null));
}));
