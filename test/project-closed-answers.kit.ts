// A closed project with one of everything in it, for the questions of private-answers-kit.ts: Noah and an agent that works for Noah ask every action about each of these, and about one that was never there. The answers must be the same.
import { ok, okAs } from "./vault-turn-asker-kit.ts";
import { one } from "./private-answers-kit.ts";
import type { Place } from "./private-answers-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

// These keep an id the caller wrote, real or not, with the caller's own thing, and answer the same for both. What it can be used for is tried in project.closed.uses.live.test.ts. A chat or channel is not in here: it must not be made in a folder or for a record that is not there.
export const KEEPS = /^(automations_defs|automations_versions|engine_task_baton|notifications_rules|notifications_mutes|scheduler_api_schedules|sites_site|tasks_meta|tasks_core|terminal_rules|runs_items|reports_client_report): /;
export const WORD = "Zanzibar";

export async function closedProject(d: Daemon): Promise<Place> {
  const olivia = (cap: string, input: object) => okAs(d, "usr_olivia", cap, { ...input });
  const agentId = String((await olivia("agents.create", { name: "Mira", role: "Helps" })).agent.agentId);
  const helper = String((await okAs(d, "usr_noah", "agents.create", { name: "Noah's helper", role: "Helps" })).agent.agentId);
  const { projectId, recordId, folderId, channelId } = await olivia("projects.create", { type: "project", title: `${WORD} plan` });
  const main = await one(d, "SELECT id FROM chat_thread WHERE channelId = ? ORDER BY rowid LIMIT 1", channelId);
  const sub = String((await olivia("files.folder.create", { name: `${WORD} papers`, parentId: folderId })).folder.folderId);
  const file = String((await olivia("files.create", { folderId: sub, name: `${WORD}.md`, content: { text: WORD } })).file.fileId);
  const task = String((await olivia("tasks.create", { title: `${WORD} task`, assigned: { kind: "person", id: "usr_olivia" }, recordId })).task.id);
  const run = String((await olivia("runs.start", { kind: "other", owner: "usr_olivia", name: `${WORD} run`, subject: { type: "record", id: recordId } })).runId);
  const automation = String((await olivia("automations.create", { name: `${WORD} letters`, folderId })).automation.id);
  const goal = await olivia("goals.create", { title: `${WORD} goal`, finish: { kind: "number", line: `${WORD} number`, target: 10, source: { kind: "records", type: "contact" } }, deadline: 1999999999000, leadAgentId: agentId, projectId });
  const goalFolder = await one(d, "SELECT folder_id AS id FROM goals_goal WHERE folder_id IS NOT NULL");
  const post = await olivia("forum.post", { body: `${WORD} post`, place: "project", projectId });
  const fact = await olivia("memory.remember", { text: `${WORD} fact`, projectId });
  const thread = String((await olivia("threads.start", { kind: "chat", projectId, agentIds: [agentId], title: `${WORD} thread` })).thread.threadId);
  const said = await olivia("chat.post", { threadId: thread, body: `${WORD} message` });
  await one(d, "SELECT run_id AS id FROM runs_node WHERE thread_id = ?", thread); // the engine makes its tables with the first reply
  const turn = await one(d, "SELECT turn_id AS id FROM engine_turns WHERE thread_id = ?", thread);
  await ok(d, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
  await d.hooks?.pump?.();
  const place: Place = {
    who: ["usr_noah", `${helper}+usr_noah`],
    targets: {
      project: [["the project", projectId]],
      record: [["its record", recordId]],
      folder: [["its folder", folderId], ["a folder in it", sub], ["the folder of its goal", goalFolder]],
      file: [["a file in it", file]],
      task: [["a task in it", task]],
      run: [["a run about it", run]],
      automation: [["an automation in it", automation]],
      goal: [["a goal in it", goal.goal.goalId ?? goal.goal.id]],
      post: [["a post in it", post.post.postId ?? post.post.id]],
      fact: [["a fact in it", fact.fact.factId ?? fact.fact.id]],
      chat: [["its main chat", main], ["a thread in it", thread]],
      message: [["a message in it", String(said.messageId ?? said.message?.messageId)]],
      turn: [["a reply in it", turn]],
      ...(channelId ? { channel: [["its channel", channelId] as [string, string]] } : {}),
    },
  };
  for (const [what, id] of Object.values(place.targets).flat()) if (!id || id === "undefined") throw new Error(`no id for ${what}`);
  return place;
}
