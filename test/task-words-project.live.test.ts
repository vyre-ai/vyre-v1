// Opening a whole project does not let out what an agent wrote in it from a closed task, on a real server. The other ways are in task-words-ways.live.test.ts; each file starts its own server, so neither runs near its time limit.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this
const LIMIT = { timeout: 240_000 };
const NOAH = { kind: "person", id: "usr_noah" };
let c: Company;
const noah = (taskId: string): Promise<string> => c.sees("usr_noah", "tasks.get", { taskId });
const make = (more: object): string => tool("tasks_create", { title: "From the closed one", summary: "Walk away at 310k", ...more, ...key() });
/** An agent opening a project to somebody waits for Olivia, whatever is in it. These chats are set to never ask, so it is refused for that and Noah gets nothing. */
const NEEDS_HER = /permission\.never_ask/;

before(async () => void (c = await company()), { timeout: 300_000 });
after(() => c?.stop());

/** A project of Olivia that Noah can not open, which her agent may share. */
async function shutProject(title: string): Promise<{ projectId: string; recordId: string }> {
  const p = await c.olivia("projects.create", { type: "project", title });
  await c.olivia("access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
  await c.olivia("projects.members.set", { projectId: p.projectId, principal: c.agent, role: "lead" });
  await c.olivia("access.share", { resource: { type: "record", id: p.recordId }, subject: { kind: "agent", id: c.agent }, level: "manage" });
  await c.pump();
  assert.match(await c.sees("usr_noah", "projects.get", { projectId: p.projectId }), /REFUSED/);
  return p;
}

for (const type of ["record", "project"] as const)
  test(`opening a whole project to Noah by its ${type}: waits for Olivia, and Noah reads nothing before, with a clean task in it and with one made from a closed task`, LIMIT, async () => {
    const source = await shutProject(`Source by ${type}`);
    const closed = (await c.olivia("tasks.create", { title: "Limit is 310k", recordId: source.recordId, assigned: { kind: "person", id: "usr_olivia" } })).task.id as string;
    for (const [words, ...first] of [["Ask about parking"], ["Walk away at 310k", tool("tasks_get", { taskId: closed })]] as [string, ...string[]][]) {
      const p = await shutProject(`${words} by ${type}`);
      const made = await c.turn(await c.chat(), ...first, make({ title: "Prepare", summary: words, recordId: p.recordId }));
      const id = /"id":"(tsk_[a-z0-9]+)","kind":"work","title":"Prepare/.exec(made)?.[1];
      assert.ok(id, made);
      assert.match(await noah(id), /REFUSED/, "not his yet");
      const said = await c.turn(await c.chat(), tool("access_share", { resource: { type, id: type === "record" ? p.recordId : p.projectId }, subject: NOAH, level: "view", ...key() }));
      await c.pump();
      assert.match(said, NEEDS_HER);
      assert.match(await noah(id), /REFUSED/);
    }
  });
