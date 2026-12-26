// A Forum post that names an agent that is paused: it starts once, when it is turned on again, also when the server was started again in between.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, hostLog, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { ok } from "./member-key-kit.ts";
import { notices, read, scene, settle, worked } from "./support/forum-tags-kit.ts";

test("a paused agent that a post names starts once, when it is turned on again, also after a restart in between", { timeout: 240_000 }, async (t) => {
  const dir = seededDir();
  let up = await boot(dir, standIn, undefined, { now: () => Date.now() });
  t.after(async () => {
    await up.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { dana, agent, post } = await scene(up);
  await ok(up, up.token, "agents.pause", { agentId: agent.id, reason: "holiday" });
  const { post: made, notTold } = await post("Who can call the scaffold firm?");
  assert.equal(notTold, undefined, "both can be told");
  await settle(up);
  assert.equal(worked(dir, made.postId, agent.id), 0, "nothing while it is paused");
  await up.stop();
  up = await boot(dir, standIn, undefined, { now: () => Date.now() });
  await settle(up);
  assert.equal(worked(dir, made.postId, agent.id), 0);
  await ok(up, up.token, "agents.resume", { agentId: agent.id });
  await waitFor(async () => (await up.hooks?.pump?.(), worked(dir, made.postId, agent.id) > 0 ? true : null), 30_000, () => hostLog(up));
  await settle(up);
  assert.equal(worked(dir, made.postId, agent.id), 1);
  const [notice, ...more] = await notices(up, dana.token, made.postId);
  assert.equal(more.length, 0);
  assert.match(JSON.stringify(notice), /mentioned you in the Forum/);
});

test("a colleague whose access is taken back while the agent is paused starts nobody when it is turned on again", { timeout: 240_000 }, async (t) => {
  const dir = seededDir();
  const up = await boot(dir, standIn, undefined, { now: () => Date.now() });
  t.after(async () => {
    await up.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { dana, agent, projectId } = await scene(up);
  const mayGiveWork = async () => ((await ok(up, dana.token, "agents.outside.usable", { agentId: agent.id })) as { usable: boolean }).usable;
  const tag = async (body: string) => (await ok(up, dana.token, "forum.post", { place: "project", projectId, body, mentions: [{ kind: "agent", id: agent.id }] })) as { post: { postId: string }; notTold?: unknown };
  const turn = async (on: boolean) => ok(up, up.token, on ? "agents.resume" : "agents.pause", on ? { agentId: agent.id } : { agentId: agent.id, reason: "holiday" });
  const held = () => read(dir, "SELECT * FROM engine_wait_held WHERE agent_id = ?", agent.id).length;
  assert.equal(await mayGiveWork(), true);
  // she still may: it starts
  await turn(false);
  const first = await tag("Who can call the scaffold firm?");
  assert.equal(first.notTold, undefined);
  await settle(up);
  assert.equal(held(), 1);
  await turn(true);
  await waitFor(async () => (await up.hooks?.pump?.(), worked(dir, first.post.postId, agent.id) > 0 ? true : null), 30_000, () => hostLog(up));
  // taken back in between: it does not
  await turn(false);
  const second = await tag("And who pays them?");
  await settle(up);
  assert.equal(held(), 1);
  await ok(up, up.token, "access.unshare", { resource: { type: "agent", id: agent.id }, subject: { kind: "group", id: "grp_everyone" } });
  assert.equal(await mayGiveWork(), false);
  await turn(true);
  await waitFor(async () => (await up.hooks?.pump?.(), held() === 0 ? true : null), 30_000, () => hostLog(up));
  await settle(up);
  const turns = read(dir, "SELECT * FROM engine_thread_queue WHERE agent_id = ?", agent.id).filter((q) => q["from_principal"] === dana.personId);
  assert.equal(turns.length, 1, "only the first post started it");
  assert.notEqual(second.post.postId, first.post.postId);
});
