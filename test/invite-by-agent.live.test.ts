// An agent invites somebody, on a real daemon: a person approves the card, the invited person comes in, and the list of invitations still opens.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, ok, standIn } from "./member-key-kit.ts";
import { joinGuest } from "./guest-channel-kit.ts";

const AGENT = "tok-agent";
const OWNER = "tok-owner";
const dir = seededDir();
let d: Awaited<ReturnType<typeof boot>>;
let agent = "";
let owner = "";
let space = "";

before(async () => {
  // the company is set up as its owner first; then the same company is opened again with a sign-in for the owner and for the agent
  const first = await boot(dir, standIn);
  d = first;
  agent = (await ok(first, first.token, "agents.create", { name: "Dex", role: "You help." })).agent.agentId;
  owner = (await ok(first, first.token, "members.invites.create", { role: "rol_guest" })).invite.createdBy;
  const s = (await ok(first, first.token, "spaces.get")).space;
  space = s.spaceId ?? s.id;
  const roleId = (await ok(first, first.token, "access.roles.create", { name: "Inviter", idempotencyKey: "r1" })).role.id as string;
  const permissions = ["members.invite"];
  const seen = await ok(first, first.token, "access.roles.preview", { roleId, permissions });
  await ok(first, first.token, "access.roles.apply", { roleId, permissions, previewHash: seen.previewHash, idempotencyKey: "r2" });
  await ok(first, first.token, "access.roles.assign", { subject: { kind: "agent", id: agent }, roleId, idempotencyKey: "r3" });
  await first.stop();
  d = await boot(dir, standIn, undefined, {
    session: (h) => {
      const t = String(h["authorization"] ?? "");
      if (t === `Bearer ${AGENT}`) return { space, principal: { kind: "agent", id: agent }, actingFor: owner };
      if (t === `Bearer ${OWNER}`) return { space, principal: { kind: "person", id: owner }, device: "invite-by-agent" };
      return null;
    },
  });
});
after(async () => {
  await d?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("somebody an agent invited comes in, once a person said yes", async () => {
  const asked = await api(d, AGENT, "members.invites.create", { role: "rol_member", email: "ann@example.com", idempotencyKey: "a1" });
  assert.equal(asked.status, 202, JSON.stringify(asked.data));
  const yes = await ok(d, OWNER, "tasks.act", { taskId: asked.data.taskId, action: "approve", idempotencyKey: "y1" });
  const link = yes.result.sent.link as string;
  assert.equal(yes.result.sent.invite.createdBy, agent);

  const code = /\/join\/([^#/?]+)/.exec(link)![1];
  const page = await api(d, null, "members.invites.preview", { code });
  assert.equal(page.status, 200, JSON.stringify(page.data));
  assert.equal((page.data.data ?? page.data).invitedBy, "Dex", "the join page names who invited them");

  const ann = await joinGuest(d, link, "ann");
  const list = await ok(d, OWNER, "members.invites.list", {});
  const row = list.invites.find((i: { createdBy: string }) => i.createdBy === agent);
  assert.equal(row?.state, "accepted");
  assert.equal(row?.acceptedBy, ann.personId);
});
