// A real server and a group chat that works on a closed task, with Mia in it. The agent can read the one task that chat is for, because it has to do it; nothing beside that task opens there.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";

test("in the chat of a closed task the agent reads that task for its person, and nothing beside it", { timeout: 110_000 }, async () => {
  process.env["REACH_WAIT"] ??= "60000"; // a busy machine answers late, and a late answer is not a refusal
  const r = await bootReach();
  try {
    const bot = (await r.must("owner", "agents.create", { name: "Botty", role: "You help.", sharing: "everyone" })).agent.agentId as string;
    const p = await r.must("owner", "projects.create", { type: "project", title: "ZEBRA takeover", members: [{ principal: bot, role: "member" }] });
    await r.must("owner", "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
    await r.must("owner", "access.share", { resource: { type: "record", id: p.recordId }, subject: { kind: "agent", id: bot }, level: "edit" });
    const make = async (title: string): Promise<{ id: string; threadId: string }> => {
      const id = /tsk_[a-z0-9]+/.exec(JSON.stringify(await r.must("owner", "tasks.create", { title, recordId: p.recordId, assigned: { kind: "agent", id: bot } })))![0];
      const got = await r.must("owner", "tasks.get", { taskId: id });
      return { id, threadId: (got.threadId ?? got.task?.threadId) as string };
    };
    const [own, beside] = [await make("ZEBRA papers"), await make("YAK papers")];
    assert.ok(own.threadId, "the task has a chat");
    await r.as("owner", "threads.members.add", { threadId: own.threadId, personId: "usr_mia" });
    assert.notEqual((await r.as("usr_mia", "chat.messages.list", { threadId: own.threadId })).status, 200, "the chat on the task's own page is as closed as the task, also to who is added to it");
    // a group chat that was there first and then got the task
    const threadId = (await r.must("owner", "chat.start", { kind: "chat", agentIds: [bot] })).thread.threadId as string;
    await r.must("owner", "threads.members.add", { threadId, personId: "usr_mia", fromStart: true });
    await r.must("owner", "tasks.update", { taskId: own.id, workerThread: threadId });
    assert.equal((await r.as("usr_mia", "chat.messages.list", { threadId })).status, 200, "Mia reads the group chat");
    assert.notEqual((await r.as("usr_mia", "tasks.get", { taskId: own.id })).status, 200, "and may not open the task");

    const ask = async (who: string, asked: [tool: string, input: object][]): Promise<string[]> => {
      const out = await r.chain(who as "owner", asked.map(([tool, input], i) => ({ k: `q${i}`, tool, input: () => input as Record<string, unknown> })), undefined, bot, threadId);
      return asked.map((_a, i) => `${out[`q${i}`]?.ok ? "OPENED" : "refused"} ${out[`q${i}`]?.text ?? "not run"}`);
    };
    const [read, near, past, note, handed] = await ask("owner", [
      ["tasks_get", { taskId: own.id }],
      ["tasks_get", { taskId: beside.id }],
      ["tasks_history", { taskId: own.id }],
      ["tasks_working_notes_set", { taskId: own.id, key: "a", value: "b" }],
      ["task_submit", { taskId: own.id, summary: "did it" }],
    ]);
    assert.doesNotMatch(note! + handed!, /YAK|ZEBRA/, "what it hears back of its own reports has nothing of the task in it");
    assert.match(read!, /^OPENED.*ZEBRA papers/s, "Olivia asks, and the agent reads the task the chat is for");
    assert.doesNotMatch(read!, /YAK/);
    for (const said of [near, past]) assert.match(said!, /^refused/);
    assert.doesNotMatch(near! + past!, /YAK|ZEBRA/);
    const [hers] = await ask("usr_mia", [["tasks_get", { taskId: own.id }]]);
    assert.match(hers!, /^refused/, "Mia asks, and it is not there");
    assert.doesNotMatch(hers!, /ZEBRA/);
    assert.doesNotMatch(JSON.stringify((await r.as("usr_mia", "chat.messages.list", { threadId })).data), /YAK|ZEBRA/);
  } finally {
    await r.stop();
  }
});
