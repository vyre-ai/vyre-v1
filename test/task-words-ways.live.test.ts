// What an agent had read goes along with the words it writes on a task, on a real server (guard, ways out 1 and 2). Each refusal has a twin that must work.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this
const LIMIT = { timeout: 240_000 };
const NOAH = { kind: "person", id: "usr_noah" };
let c: Company;
const noah = (taskId: string): Promise<string> => c.sees("usr_noah", "tasks.get", { taskId });
const update = (taskId: string, summary: string): string => tool("tasks_update", { taskId, summary, ...key() });
const written = async (taskId: string): Promise<string> => JSON.stringify(await c.as("usr_olivia", "tasks.get", { taskId }));

before(async () => void (c = await company()), { timeout: 300_000 });
after(() => c?.stop());

test("on a task Noah has, the agent writes what it likes, and nothing after it read the closed task", LIMIT, async () => {
  const id = (await c.olivia("tasks.create", { title: "Call the client", assigned: { kind: "agent", id: c.agent }, reviewer: NOAH })).task.id;
  const said = await c.turn(await c.chat(), update(id, "Ask about parking"));
  assert.match(await noah(id), /Ask about parking/, said);
  const chat = await c.chat();
  assert.match(await c.turn(chat, c.read, update(id, "Walk away at 310k")), /not_open_to_everyone/);
  assert.match(await c.turn(chat, tool("tasks_working_notes_set", { taskId: id, key: "limit", value: "310k", ...key() })), /not_open_to_everyone/);
  assert.doesNotMatch(await noah(id), /310k/);
});

/** A task the agent makes in a private chat of Olivia. A clean one is open to the company; one made from the closed task is hers alone, until somebody is put on it. */
async function made(title: string, summary: string, ...first: string[]): Promise<string> {
  const said = await c.turn(await c.chat(), ...first, tool("tasks_create", { title, summary, ...key() }));
  const id = /"id":"(tsk_[a-z0-9]+)","kind":"work","title":"(?!Limit is)/.exec(said)?.[1];
  assert.ok(id, said);
  assert.match(await written(id), new RegExp(summary), "Olivia has the words in her own task");
  if (first.length > 0) assert.match(await noah(id), /REFUSED/, "Noah can not open it yet");
  else assert.match(await noah(id), new RegExp(summary), "a clean one is an ordinary task");
  return id;
}
const NOT_OPEN = /not_open_to_everyone/;
/** An agent sharing something with somebody waits for Olivia, clean or not. These chats are set to never ask, so it is refused for that. */
const NEEDS_HER = /permission\.never_ask/;

for (const [how, line, answer] of [
  ["handing it over", (taskId: string) => tool("tasks_assign", { taskId, slot: "assigned", to: NOAH, ...key() }), NOT_OPEN],
  ["sharing it", (taskId: string) => tool("access_share", { resource: { type: "task", id: taskId }, subject: NOAH, level: "view", ...key() }), NEEDS_HER],
] as const)
  test(`${how} from a new chat: a task made from the closed task does not go to Noah`, LIMIT, async () => {
    const clean = await made(`Clean ${how}`, "Ask about parking");
    const said = await c.turn(await c.chat(), line(clean));
    // a clean one is handed over at once; sharing it is Olivia's to say
    if (answer === NOT_OPEN) assert.doesNotMatch(said, /not_open_to_everyone|"error"/, said);
    else assert.match(said, NEEDS_HER, said);
    const closed = await made(`Closed ${how}`, "Walk away at 310k", c.read);
    assert.match(await c.turn(await c.chat(), line(closed)), answer);
    assert.match(await noah(closed), /REFUSED/);
  });

test("adding a follower from a new chat: Noah follows a clean task, not one made from the closed task", LIMIT, async () => {
  const follow = (taskId: string): string => tool("tasks_followers_add", { taskId, follower: "usr_noah", ...key() });
  const clean = await made("Clean to follow", "Ask about parking");
  const said = await c.turn(await c.chat(), follow(clean));
  assert.match(await written(clean), /"followers":\["usr_noah"\]/, said);
  const closed = await made("Closed to follow", "Walk away at 310k", c.read);
  assert.match(await c.turn(await c.chat(), follow(closed)), NOT_OPEN);
});

test("Olivia herself may give such a task to Noah", LIMIT, async () => {
  const id = await made("Hers to give", "Walk away at 310k", c.read);
  await c.olivia("tasks.assign", { taskId: id, slot: "assigned", to: NOAH });
  assert.match(await noah(id), /310k/);
});

const make = (more: object): string => tool("tasks_create", { title: "From the closed one", summary: "Walk away at 310k", ...more, ...key() });

test("making it with Noah on it, or in a chat he is in, is refused", LIMIT, async () => {
  for (const slot of ["assigned", "reviewer", "approver"]) assert.match(await c.turn(await c.chat(), c.read, make({ [slot]: NOAH })), NOT_OPEN, slot);
  const joined = await c.chat();
  assert.match(await c.turn(joined, c.read), /310k/, "the agent knows it from when Olivia was alone in the chat");
  await c.letIn("usr_noah", joined);
  assert.match(await c.turn(joined, make({})), /privately/);
  assert.doesNotMatch(await c.turn(await c.room("usr_noah"), c.read), /310k/, "with Noah in the chat it does not open the task");
  assert.doesNotMatch(await c.sees("usr_noah", "tasks.list", { scope: "all", limit: 500 }), /From the closed one/);
});

test("naming another chat as its source does not open it to Noah", LIMIT, async () => {
  const hall = await c.channel("hall-of-noah", ["usr_noah"]);
  const said = await c.turn(await c.chat(), c.read, make({ source: { kind: "chat", id: hall } }));
  assert.match(said, /"title":"From the closed one"/, "it is made");
  assert.doesNotMatch(await c.sees("usr_noah", "tasks.list", { scope: "all", limit: 500 }), /From the closed one/, said);
});

test("in a project everybody can open it is not made, and not moved there later", LIMIT, async () => {
  const { projectId, recordId } = await c.olivia("projects.create", { type: "project", title: "Open work" });
  assert.match(await c.sees("usr_noah", "projects.get", { projectId }), /Open work/, "Noah can open the project");
  await c.olivia("access.share", { resource: { type: "record", id: recordId }, subject: { kind: "agent", id: c.agent }, level: "edit" });
  assert.match(await c.turn(await c.chat(), make({ recordId })), /TOOL RESULT ok/, "a clean one is made there");
  assert.match(await c.turn(await c.chat(), c.read, make({ recordId })), NOT_OPEN);
  const move = (taskId: string): string => tool("tasks_links_add", { taskId, recordId, ...key() });
  const clean = await made("Clean to file later", "Ask about parking");
  assert.match(await c.turn(await c.chat(), move(clean)), /TOOL RESULT ok/, "a clean one is moved there");
  const id = await made("To file later", "Walk away at 310k", c.read);
  assert.match(await c.turn(await c.chat(), move(id)), /not_open_to_everyone|permission\.never_ask/, "refused, or it would have needed her yes first");
  assert.match(await noah(id), /REFUSED/);
});
