// An agent that opens a place holding words from a closed task asks its person first, and the question says so, on a real server. Each way has a harmless twin: asked too, without that warning, and after the yes it works.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";
import { waitFor } from "./memory-live-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this
const LIMIT = { timeout: 100_000 };
const WARNING = /Show others words from something not all of them may open/;
interface Place {
  projectId: string;
  recordId: string;
}
let c: Company;

before(async () => void (c = await company()), { timeout: 300_000 });
after(() => c?.stop());

/** A project of Olivia that Noah can not open, which her agent leads. */
async function shutProject(title: string): Promise<Place> {
  const p = (await c.olivia("projects.create", { type: "project", title })) as Place;
  await c.olivia("access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
  await c.olivia("projects.members.set", { projectId: p.projectId, principal: c.agent, role: "lead" });
  await c.olivia("access.share", { resource: { type: "record", id: p.recordId }, subject: { kind: "agent", id: c.agent }, level: "manage" });
  await c.pump();
  return p;
}
const held = async (): Promise<string[]> => ((await c.as("usr_olivia", "gate.holds.list", { states: ["held"] })).holds as { taskId: string }[]).map((h) => h.taskId);
const noah = (taskId: string): Promise<string> => c.sees("usr_noah", "tasks.get", { taskId });

const WAYS: [string, (p: Place, chatId: string) => string][] = [
  ["adding Noah to the project", (p) => tool("projects_members_set", { projectId: p.projectId, principal: "usr_noah", role: "member", ...key() })],
  ["opening the project to everybody", (p) => tool("access_audience_set", { resource: { type: "record", id: p.recordId }, audience: "space", ...key() })],
  ["adding Noah to the chat it was made in", (_p, threadId) => tool("threads_members_add", { threadId, personId: "usr_noah", ...key() })],
];
for (const [how, line] of WAYS)
  for (const closed of [false, true])
    test(`${how}, with ${closed ? "words from a closed task: Olivia is warned" : "harmless words: Olivia is asked as always"}`, LIMIT, async () => {
      const inChat = how.includes("chat");
      const words = closed ? "Walk away at 310k" : "Ask about parking";
      const p = await shutProject(`${how} ${closed}`);
      const source = await shutProject(`Source of ${how} ${closed}`);
      const secret = (await c.olivia("tasks.create", { title: "Limit is 310k", recordId: source.recordId, assigned: { kind: "person", id: "usr_olivia" } })).task.id as string;
      const from = await c.chat();
      const made = await c.turn(from, ...(closed ? [tool("tasks_get", { taskId: secret })] : []), tool("tasks_create", { title: "Prepare", summary: words, ...(inChat ? {} : { recordId: p.recordId }), ...key() }));
      const id = /"id":"(tsk_[a-z0-9]+)","kind":"work","title":"Prepare/.exec(made)?.[1];
      assert.ok(id, made);

      const was = new Set(await held());
      const next = await c.chat();
      await c.as("usr_olivia", "threads.set_mode", { threadId: next, mode: "auto" });
      await c.say("usr_olivia", next, line(p, from));
      const asked = (await waitFor(async () => {
        await c.pump();
        return (await held()).find((t) => !was.has(t)) ?? null;
      })) as string;
      const question = String((await c.as("usr_olivia", "tasks.get", { taskId: asked })).task.title);
      if (closed) assert.match(question, WARNING);
      else assert.doesNotMatch(question, WARNING);
      if (closed || !inChat) assert.match(await noah(id), /REFUSED/, "not before her yes");

      await c.as("usr_olivia", "tasks.act", { taskId: asked, action: "approve", ...key() });
      await c.pump();
      if (inChat) assert.doesNotMatch(await c.sees("usr_noah", "chat.messages.list", { threadId: from }), /REFUSED/, "after her yes he is in the chat");
      // being in the chat does not open a task made from closed words: that takes somebody putting him on it
      if (inChat && closed) assert.match(await noah(id), /REFUSED/);
      else assert.match(await noah(id), new RegExp(words), "after her yes it works, so the way is a real one");
    });

test("a private task put in the project while the question waits: her yes opens nothing, the question names both, and the next yes counts", LIMIT, async () => {
  const p = await shutProject("Late");
  const source = await shutProject("Source of late");
  const secret = (await c.olivia("tasks.create", { title: "Limit is 310k", recordId: source.recordId, assigned: { kind: "person", id: "usr_olivia" } })).task.id as string;
  const put = async (title: string): Promise<string> => {
    const made = await c.turn(await c.chat(), tool("tasks_get", { taskId: secret }), tool("tasks_create", { title, summary: "Walk away at 310k", recordId: p.recordId, ...key() }));
    const id = new RegExp(`"id":"(tsk_[a-z0-9]+)","kind":"work","title":"${title}`).exec(made)?.[1];
    assert.ok(id, made);
    return id;
  };
  const known = await put("Early words");
  const was = new Set(await held());
  const next = await c.chat();
  await c.as("usr_olivia", "threads.set_mode", { threadId: next, mode: "auto" });
  await c.say("usr_olivia", next, tool("projects_members_set", { projectId: p.projectId, principal: "usr_noah", role: "member", ...key() }));
  const asked = (await waitFor(async () => {
    await c.pump();
    return (await held()).find((t) => !was.has(t)) ?? null;
  })) as string;
  const card = async (): Promise<string> => JSON.stringify((await c.as("usr_olivia", "tasks.get", { taskId: asked })).task.blocks);
  assert.match(await card(), /Tasks with private words \(1\): Early words/);

  const late = await put("Late words");
  await assert.rejects(c.as("usr_olivia", "tasks.act", { taskId: asked, action: "approve", ...key() }), /changed while it waited/);
  await c.pump();
  for (const id of [known, late]) assert.match(await noah(id), /REFUSED/, "her yes was for one task, so nothing is opened");
  assert.match(await card(), /Tasks with private words \(2\): (Early words, Late words|Late words, Early words)/);

  // she reads the question again, and her yes says which version she read
  const { digest } = (await c.as("usr_olivia", "tasks.get", { taskId: asked })).task;
  await c.as("usr_olivia", "tasks.act", { taskId: asked, action: "approve", digest, ...key() });
  await c.pump();
  for (const id of [known, late]) assert.match(await noah(id), /Walk away at 310k/);
});
