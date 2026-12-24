// An agent changes something it may change, and access ends with that change. What follows from it never waits for a second yes, and nobody keeps a way in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { boot, connect, newAgent, say, seededDir, waitFor } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";

type Hold = Record<string, unknown>;
function holdsIn(dir: string): Hold[] {
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (!f.endsWith(".db")) continue;
    const db = new DatabaseSync(`${dir}/${f}`, { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gate_holds'").get()) return db.prepare("SELECT * FROM gate_holds").all() as Hold[];
    } finally {
      db.close();
    }
  }
  throw new Error("the Gate's tables were not found");
}
const asked = (dir: string): string[] => holdsIn(dir).map((h) => `${String(h["cap_name"])} ${String(h["state"])}`);

async function space(t: TestContext) {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  return { d, dir, agent: await newAgent(d, "Office helper"), dana: await join(d, "dana") };
}

test("only the owner takes a helper off a goal: an agent is told so, and the owner's change ends the folder at once", { timeout: 180_000 }, async (t) => {
  const { d, dir, agent, dana } = await space(t);
  const goalId = (await ok(d, d.token, "goals.create", { title: "Acme message", finish: { kind: "owner", line: "The message is sent" }, deadline: Date.now() + 5 * 864e5, leadAgentId: agent.id, helpers: [{ kind: "person", id: dana.personId }], start: true })).goal.id;
  const folderId = (await ok(d, d.token, "goals.folder", { goalId })).folderId;
  const opens = async (): Promise<number> => (await api(d, dana.token, "files.folder.get", { folderId })).status;
  const helpers = async (): Promise<number> => (await ok(d, d.token, "goals.get", { goalId })).goal.helpers.length;
  assert.equal(await opens(), 200, "a helper opens the folder of the goal");
  const { reply } = await say(d, agent.id, `TOOL goals_update ${JSON.stringify({ goalId, helpers: [] })}`, "clean-goal");
  assert.match(reply, /owner_press_only/);
  assert.equal(await helpers(), 1, "the agent changed nothing");
  await ok(d, d.token, "goals.update", { goalId, helpers: [] });
  assert.equal(await helpers(), 0);
  assert.notEqual(await opens(), 200, "the helper who was taken off keeps nothing");
  assert.deepEqual(asked(dir), []);
});

test("an agent deletes a page after one yes: the people it was shared with lose it, and nobody is asked again", { timeout: 180_000 }, async (t) => {
  const { d, dir, agent, dana } = await space(t);
  const made = await ok(d, d.token, "sites.artifact_publish", { title: "Q3 plan", html: "<h1>Q3</h1>" });
  t.diagnostic(JSON.stringify(made).slice(0, 600));
  const siteId = made.artifactId as string;
  await ok(d, d.token, "access.share", { resource: { type: "site", id: siteId }, subject: { kind: "person", id: dana.personId }, level: "view" });
  await ok(d, d.token, "access.share", { resource: { type: "site", id: siteId }, subject: { kind: "agent", id: agent.id }, level: "manage" });
  const opens = async (): Promise<number> => (await api(d, dana.token, "sites.get", { siteId })).status;
  assert.equal(await opens(), 200, "she opens it while it is shared with her");
  const turn = say(d, agent.id, `TOOL sites_delete ${JSON.stringify({ siteId })}`, "clean-site").then((r) => r.reply, (e: unknown) => `ERR ${String(e).slice(0, 3000)}`);
  const h = await waitFor(async () => holdsIn(dir).find((x) => x["cap_name"] === "sites.delete" && String(x["task_id"]).startsWith("tsk_")) ?? null, 30_000);
  const yes = await api(d, d.token, "tasks.act", { taskId: h["task_id"], action: "approve", idempotencyKey: "clean-yes" });
  const reply = await Promise.race([turn, new Promise<string>((r) => setTimeout(() => r("NO REPLY"), 30_000).unref())]);
  const grants = (await ok(d, d.token, "access.grants.list", { resource: { type: "site", id: siteId } })).grants as unknown[];
  const state = { yes: yes.status, dana: await opens(), grants: grants.length, asked: asked(dir) };
  t.diagnostic(`${JSON.stringify(state)} | ${reply.slice(0, 1500)}`);
  assert.notEqual(state.dana, 200);
  assert.equal(state.grants, 0, "a deleted page is shared with nobody");
  assert.deepEqual(state.asked.filter((x) => x.endsWith(" held")), [], "one yes is enough");
});
