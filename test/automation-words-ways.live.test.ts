// What an agent had read goes along with the words it writes into an automation, on a real server: as a template, in a shared automation, to a new follower, and in a chat with somebody else.
// Each refusal has a twin that must work, so a check that refuses everything fails here too.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import { waitFor } from "./memory-live-kit.ts";
import type { Company } from "./closed-words-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const LIMIT = { timeout: 240_000 };
let c: Company, team: string;
const post = (text: string): Any => ({ triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId: team, text } }] });
const rowOf = (name: string): Any => c.d.db.all("SELECT id, version FROM automations_defs WHERE name = ?", name)[0];
const holds = (id: string, words: string): boolean => JSON.stringify(c.d.db.all("SELECT definition FROM automations_defs WHERE id = ?", id)).includes(words);

const write = async (name: string, ...first: string[]): Promise<Any> => {
  await c.turn(await c.chat(), ...first, tool("automations_create", { name, definition: post(`${name} 310k`), ...key() }));
  const made = rowOf(name);
  assert.ok(made, `${name} was made`);
  return made;
};
const shared = async (name: string): Promise<string> => {
  const { id } = (await c.olivia("automations.create", { name, definition: post("hello") })).automation;
  await c.olivia("automations.promote", { automationId: id, confirm: true });
  return id;
};
const change = (id: string): string =>
  tool("automations_update", { automationId: id, expectedVersion: Number(c.d.db.all("SELECT version FROM automations_defs WHERE id = ?", id)[0].version), definition: post("310k"), ...key() });

before(async () => {
  c = await company();
  // open: a company automation is only turned on when its step posts in an open channel
  team = (await c.olivia("channels.create", { name: "launch", visibility: "public", memberIds: ["usr_noah", "usr_adam"], agentIds: [c.agent] })).channel.mainThreadId;
  const role = (await c.olivia("access.roles.create", { name: "Templates", cloneFrom: "rol_member", assignableToAgents: true })).role;
  const permissions = [...new Set([...role.permissions, "kits.publish", "kits.install"])];
  const { previewHash } = await c.olivia("access.roles.preview", { roleId: role.id, permissions });
  await c.olivia("access.roles.apply", { roleId: role.id, permissions, previewHash });
  await c.olivia("access.roles.assign", { roleId: role.id, subject: { kind: "agent", id: c.agent } });
}, { timeout: 300_000 });
after(() => c?.stop());

const template = async (name: string, threadId: string): Promise<string> => {
  const { id } = rowOf(name);
  return c.turn(threadId, tool("automations_get", { automationId: id }), tool("templates_save", { kind: "automation", ref: id, title: name, ...key() }));
};
const saved = (name: string): number => c.d.db.all("SELECT id FROM templates_template WHERE title = ?", name).length;

// first of all: the list holds names, and later some were made from the closed task or belong to a private automation
test("listing first, with only harmless automations there, does not stop the agent", LIMIT, async () => {
  const id = await shared("Open two");
  const said = await c.turn(await c.chat(), tool("automations_list", {}), change(id));
  assert.ok(holds(id, "310k"), said);
});

test("a template and a shared automation take what an agent wrote without reading anything closed", LIMIT, async () => {
  await write("Clean");
  const said = await template("Clean", await c.chat());
  assert.equal(saved("Clean"), 1, said);
  const id = await shared("Open one");
  const opened = await c.turn(await c.chat(), tool("automations_get", { automationId: id }), change(id));
  assert.ok(holds(id, "310k"), opened);
});

test("a template of what was made from a closed task is refused, from a new chat too", LIMIT, async () => {
  await write("Tainted", c.read);
  assert.match(await template("Tainted", await c.chat()), /not_open_to_everyone/);
  assert.equal(saved("Tainted"), 0);
});

test("a shared automation takes no words from an agent that read the closed task, or only saw a name made from it", LIMIT, async () => {
  const id = await shared("Open three");
  assert.match(await c.turn(await c.chat(), c.read, change(id)), /not_open_to_everyone/);
  assert.match(await c.turn(await c.chat(), tool("automations_list", {}), change(id)), /not_open_to_everyone/);
  assert.equal(holds(id, "310k"), false);
});

test("an agent can not add a follower who may not open what it was made from; Olivia herself can", LIMIT, async () => {
  const { id } = await write("Followed", c.read);
  const followed = (): boolean => JSON.stringify(c.d.db.all("SELECT followers FROM automations_defs WHERE id = ?", id)).includes("usr_noah");
  await c.turn(await c.chat(), tool("automations_followers_add", { automationId: id, follower: "usr_noah", ...key() }));
  assert.equal(followed(), false);
  await c.olivia("automations.followers.add", { automationId: id, follower: "usr_noah" });
  assert.equal(followed(), true);
});

test("in a chat where Olivia had it read, the agent writes nothing from it for Adam, and still does in a chat where nobody had", LIMIT, async () => {
  const make = (name: string): string => tool("automations_create", { name, definition: post("310k"), ...key() });
  await c.sharedKey(); // Adam has no account of his own
  const [quiet, read] = [await c.room("usr_adam"), await c.chat()];
  const said = await c.turnOf("usr_adam", quiet, make("Adam clean"));
  assert.ok(rowOf("Adam clean"), said);
  assert.match(await c.turn(read, c.read), /310k/, "Olivia had it read while she was alone in the chat");
  await c.letIn("usr_adam", read);
  await c.turnOf("usr_adam", read, make("Adam closed"));
  assert.equal(rowOf("Adam closed"), undefined);
});

test("an agent does not share an automation made from the closed task with Noah", LIMIT, async () => {
  const { id } = await write("Shared by hand", c.read);
  const said = await c.turn(await c.chat(), tool("access_share", { resource: { type: "automation", id }, subject: { kind: "person", id: "usr_noah" }, level: "view", ...key() }));
  assert.match(await c.sees("usr_noah", "automations.get", { automationId: id }), /REFUSED/, said);
});

test("an earlier version made from the closed task stays closed to Noah, also when an agent brings it back from a new chat", LIMIT, async () => {
  const { id } = (await c.olivia("automations.create", { name: "Went back", definition: post("hello") })).automation;
  const wrote = await c.turn(await c.chat(), c.read, change(id));
  assert.ok(holds(id, "310k"), wrote);
  await c.olivia("automations.update", { automationId: id, expectedVersion: 2, definition: post("hello") });
  await c.olivia("automations.promote", { automationId: id, confirm: true });
  await c.olivia("automations.set_enabled", { automationId: id, enabled: true }); // her yes to what stands there now
  const noah = (cap: string, more: object = {}): Promise<string> => c.sees("usr_noah", cap, { automationId: id, ...more });
  assert.match(await noah("automations.get"), /hello/, "he opens what stands there now");
  const older = await noah("automations.get", { version: 2 });
  assert.match(older, /REFUSED/);
  assert.doesNotMatch(older + (await noah("automations.versions")), /310k/);
  const [{ versionId }] = c.d.db.all("SELECT version_id AS versionId FROM automations_versions WHERE automation_id = ? AND n = 2", id);
  await c.turn(await c.chat(), tool("automations_restore_version", { automationId: id, versionId, ...key() }));
  assert.doesNotMatch((await noah("automations.get")) + (await noah("automations.versions")) + (await noah("automations.list")), /310k/);
});

test("an automation an agent wrote makes a task for Noah, unless it was made from the closed task", LIMIT, async () => {
  const NOAH = { kind: "person", id: "usr_noah" };
  const forNoah = (title: string): Any => ({ triggers: [{ key: "manual" }], nodes: [{ id: "t", key: "create_task", input: { title, assigned: { kind: "person", id: "usr_olivia" }, reviewer: NOAH } }] });
  /** The agent writes it, Olivia turns it on and runs it; answers with how the Run ended. */
  const ran = async (name: string, title: string, ...first: string[]): Promise<string> => {
    const said = await c.turn(await c.chat(), ...first, tool("automations_create", { name, definition: forNoah(title), ...key() }));
    assert.ok(rowOf(name), said);
    await c.olivia("automations.set_enabled", { automationId: rowOf(name).id, enabled: true });
    const { runId } = await c.olivia("automations.run", { automationId: rowOf(name).id });
    return waitFor(async () => {
      await c.pump();
      const { run } = await c.as("usr_olivia", "runs.get", { runId });
      return ["succeeded", "failed", "canceled", "waiting"].includes(run.status) ? JSON.stringify(run) : null;
    });
  };
  const tasks = (title: string): number => c.d.db.all("SELECT id FROM tasks_core WHERE title = ?", title).length;
  // put together while it runs: nobody could read it on the page before
  const clean = await ran("Asks Noah", "{{ 'Ask about ' + 'parking' }}");
  assert.equal(tasks("Ask about parking"), 1, clean);
  assert.match(await c.sees("usr_noah", "tasks.list", { scope: "all", limit: 500 }), /Ask about parking/, clean);
  const seen = await ran("Typed out", "Olivia read 310k", c.read);
  assert.equal(tasks("Olivia read 310k"), 1, `she read these words and turned it on: ${seen}`);
  const closed = await ran("Tells Noah", "{{ 'Walk away at ' + '310k' }}", c.read);
  assert.equal(tasks("Walk away at 310k"), 0, closed);
  assert.match(closed, /"status":"failed"/);
});

test("the log line from when an automation was made does not tell Noah its name after it is shared", LIMIT, async () => {
  const said = await c.turn(await c.chat(), c.read, tool("automations_create", { name: "Pay 310k", definition: post("hello"), ...key() }));
  const { id } = rowOf("Pay 310k") ?? assert.fail(said);
  await c.olivia("automations.promote", { automationId: id, confirm: true });
  const log = await c.sees("usr_noah", "events.list", { types: ["automation.created"], limit: 200 });
  assert.ok(log.includes(id), log);
  assert.doesNotMatch(log, /310k/);
});
