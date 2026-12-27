// On a booted server: what an agent is handed when somebody asks goes into its answer without being read first. In a chat Noah reads, it is not handed the name of a project, a job or a list of jobs that Noah may not open.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { REPEAT, bodies, chat, world } from "./support/words-world.ts";
import type { World } from "./support/words-world.ts";

const WORDS = /Zebrafish|WOMBAT/;
async function closedProject(w: World): Promise<{ projectId: string; recordId: string; taskId: string }> {
  const made = (await ok(w.d, w.owner.token, "projects.create", { type: "project", title: "Zebrafish merger" })) as unknown as { projectId: string; recordId: string };
  await ok(w.d, w.owner.token, "access.audience_set", { resource: { type: "record", id: made.recordId }, audience: "added" });
  await ok(w.d, w.owner.token, "projects.members.set", { projectId: made.projectId, principal: w.agent, role: "lead" });
  const { task } = await ok(w.d, w.owner.token, "tasks.create", { title: "Zebrafish letter", why: "Offer WOMBAT", recordId: made.recordId, assigned: { kind: "agent", id: w.agent } });
  assert.notEqual((await as(w.d, w.noah.token)("tasks.get", { taskId: task.id })).status, 200, "Noah may not open the job");
  return { ...made, taskId: task.id };
}
/** The agent repeats all it was handed. What the asker finds in the chat. */
async function repeated(w: World, threadId: string): Promise<string> {
  const answer = async (): Promise<string | null> => (await bodies(w, w.owner.token, threadId)).find((b) => !b.startsWith(REPEAT) && /threadId|privately/.test(b)) ?? null;
  await ok(w.d, w.owner.token, "chat.post", { threadId, body: `${REPEAT} now`, mentions: [{ kind: "agent", id: w.agent }] });
  return pumped(w.d, "the agent repeats what it was handed", answer);
}
const noahReads = async (w: World, threadId: string): Promise<string> => (await bodies(w, w.noah.token, threadId)).join("\n");

test("a chat about a closed project does not tell the others in it what the project is called", { timeout: 120_000 }, () =>
  world(async (w) => {
    const { projectId } = await closedProject(w);
    const about = async (): Promise<string> => (await ok(w.d, w.owner.token, "chat.start", { kind: "chat", agentIds: [w.agent], scopeType: "project", scopeId: projectId })).thread.threadId;
    const alone = await about();
    assert.match(await repeated(w, alone), /Zebrafish merger/, "alone with the agent the owner's project is named");
    const shared = await about();
    await ok(w.d, w.owner.token, "threads.members.add", { threadId: shared, personId: w.noah.id });
    assert.match(await repeated(w, shared), new RegExp(`about project ${projectId}`), "the answer stands in the chat");
    assert.doesNotMatch(await noahReads(w, shared), WORDS);
  }),
);

test("a chat about something else does not list the agent's jobs in a closed project", { timeout: 120_000 }, () =>
  world(async (w) => {
    await closedProject(w);
    const alone = await chat(w);
    assert.match(await repeated(w, alone), /Tasks in hand[\s\S]*Zebrafish letter/, "alone with the agent the job is on its list");
    const shared = await chat(w, true);
    assert.match(await repeated(w, shared), /threadId/, "the answer stands in the chat");
    assert.doesNotMatch(await noahReads(w, shared), WORDS);
  }),
);
