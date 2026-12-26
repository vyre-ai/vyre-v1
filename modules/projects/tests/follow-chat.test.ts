// Whoever closes the main chat of a project, or takes somebody out of it, means the project too.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, grantOnProject } from "../impl.ts";
import { harness, LEO, MAYA } from "../fixtures/harness.ts";
import { run } from "../fixtures/seed.ts";

type Made = { projectId: string; recordId: string; channelId: string };
type H = ReturnType<typeof harness>;

const later = Date.now() + 1e9;
const tell = (h: H, name: string, payload: Record<string, unknown>, at = later) => consumers["projects.follow_chat"].run(h.ctx as never, { name, payload, at });
const outOf = (h: H, channelId: string, personId: string, by: string, at?: number) => {
  h.world.channelPeople.get(channelId)?.delete(personId);
  return tell(h, "channel.member_removed", { channelId, personId, by, threadId: "thr_x" }, at);
};
const holds = (h: H, who: string) => h.world.grants.filter((g) => g.subject.id === who).length;
const on = async (h: H, projectId: string) =>
  ((await run(h, "projects.members.list", { projectId })) as { members: Array<{ principal: string }> }).members.map((m) => m.principal);

async function ordinary() {
  const h = harness();
  const made = (await run(h, "projects.create", { type: "project", title: "Harbour", members: [{ principal: MAYA, role: "member" }] })) as Made;
  await grantOnProject(h.ctx, made.projectId);
  h.world.channelPeople.set(made.channelId, new Set([MAYA, h.ctx.principal.id]));
  return { h, made };
}
async function moved() {
  const h = harness();
  const { channel } = h.world.handlers["channels.create"]!({ name: "margins", visibility: "public" }) as { channel: { channelId: string; visibility: string } };
  h.world.channelPeople.set(channel.channelId, new Set([MAYA]));
  Object.assign(channel, { members: [{ id: MAYA }] });
  h.world.handlers["members.get"] ??= () => ({ member: { status: "active" } });
  const made = (await run(h, "projects.from_channel", { channelId: channel.channelId })) as Made;
  await grantOnProject(h.ctx, made.projectId);
  return { h, made, channel };
}

test("taken out of the chat is taken off the project, in every project", async () => {
  for (const { h, made } of [await ordinary(), await moved()]) {
    assert.ok(holds(h, MAYA) > 0);
    await outOf(h, made.channelId, MAYA, LEO);
    assert.equal(holds(h, MAYA), 0);
    assert.equal((await on(h, made.projectId)).includes(MAYA), false);
  }
});

test("who leaves the chat by themselves keeps the project, and so does its Lead", async () => {
  const { h, made } = await ordinary();
  await outOf(h, made.channelId, MAYA, MAYA);
  assert.ok((await on(h, made.projectId)).includes(MAYA));
  await outOf(h, made.channelId, h.ctx.principal.id, LEO);
  assert.ok((await on(h, made.projectId)).includes(h.ctx.principal.id));
});

test("told late: somebody who is back in the chat, or came onto the project after it, stays", async () => {
  const back = await ordinary();
  await tell(back.h, "channel.member_removed", { channelId: back.made.channelId, personId: MAYA, by: LEO });
  assert.ok((await on(back.h, back.made.projectId)).includes(MAYA));
  const newer = await ordinary();
  await outOf(newer.h, newer.made.channelId, MAYA, LEO, 1);
  assert.ok((await on(newer.h, newer.made.projectId)).includes(MAYA));
});

test("a project that was an open channel closes with its chat; opening the chat does not open it again", async () => {
  const { h, made, channel } = await moved();
  assert.equal(holds(h, "grp_everyone"), 1);
  await tell(h, "channel.updated", { channelId: made.channelId, fields: ["name"] });
  await tell(h, "channel.updated", { channelId: made.channelId, fields: ["visibility"] });
  assert.equal(holds(h, "grp_everyone"), 1, "a new name closes nothing, and neither does a chat that is open now");
  channel.visibility = "invite";
  await tell(h, "channel.updated", { channelId: made.channelId, fields: ["visibility"] });
  assert.equal(holds(h, "grp_everyone"), 0);
  assert.ok(holds(h, MAYA) > 0, "its people keep it");
  h.world.grants.push({ subject: { kind: "group", id: "grp_everyone" }, resource: { type: "record", id: made.recordId }, level: "view", source: `project:${made.projectId}` } as never);
  await tell(h, "channel.updated", { channelId: made.channelId, fields: ["name"] });
  assert.equal(holds(h, "grp_everyone"), 1, "opened again on purpose, and the closed chat only got a new name");
  await tell(h, "channel.updated", { channelId: made.channelId, fields: ["visibility"] });
  channel.visibility = "public";
  await tell(h, "channel.updated", { channelId: made.channelId, fields: ["visibility"] });
  assert.equal(holds(h, "grp_everyone"), 0);
});

test("the chat of any other project says nothing about who the project is open to", async () => {
  const { h, made } = await ordinary();
  h.world.grants.push({ subject: { kind: "group", id: "grp_everyone" }, resource: { type: "record", id: made.recordId }, level: "view", source: `project:${made.projectId}` } as never);
  await tell(h, "channel.updated", { channelId: made.channelId, fields: ["visibility"] });
  assert.equal(holds(h, "grp_everyone"), 1);
});

test("a chat that is no project's changes nothing", async () => {
  const h = harness();
  await tell(h, "channel.member_removed", { channelId: "chn_none", personId: MAYA, by: LEO });
  await tell(h, "channel.member_removed", { personId: MAYA, by: LEO, threadId: "thr_x" });
});
