// A helper made for the chat's own project starts with no second question. One pointed at another project asks a person first. (A chat that read a stranger's words: host/tests/share-asks.test.ts.)
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootReach, type Reach } from "./support/reach-kit.ts";

let r: Reach;
type Row = { projectId: string };
let own: Row;
let other: Row;

before(async () => {
  r = await bootReach();
  own = await r.must("member", "projects.create", { type: "project", title: "Alpha" });
  other = await r.must("member", "projects.create", { type: "project", title: "Beta" });
  for (const p of [own, other]) await r.must("member", "projects.members.set", { projectId: p.projectId, principal: r.assistant("member"), role: "lead" });
  for (let i = 0; i < 4; i++) await r.d.hooks?.pump?.();
});
after(async () => {
  await r?.stop();
});

const chat = async (): Promise<string> =>
  (await r.must("member", "chat.start", { kind: "chat", agentIds: [r.assistant("member")], scopeType: "project", scopeId: own.projectId })).thread.threadId;
const agentsOn = async (p: Row): Promise<string[]> =>
  ((await r.must("member", "projects.teammates.list", { projectId: p.projectId })).teammates as Array<{ agentId: string }>).map((t) => t.agentId);
/** Starts a helper from the chat and says who got into the project and whether a person was asked. */
const start = async (threadId: string, project: Row, name: string): Promise<{ fresh: string[]; asked: boolean }> => {
  const was = new Set(await agentsOn(project));
  const input = { threadId, projectId: project.projectId, name, title: "Job", brief: "List the files." };
  const out = (await r.chain("member", [{ k: "x", tool: "crew_start", input: () => input }], undefined, undefined, threadId))["x"];
  for (let i = 0; i < 4; i++) await r.d.hooks?.pump?.();
  return { fresh: (await agentsOn(project)).filter((id) => !was.has(id)), asked: /needs approval|waiting/i.test(out?.text ?? "") };
};

test("a helper for the chat's own project starts with no question", async () => {
  const x = await start(await chat(), own, "Own");
  assert.deepEqual([x.fresh.length, x.asked], [1, false]);
});

test("a helper pointed at another project waits for a person before it gets in", async () => {
  const x = await start(await chat(), other, "Away");
  assert.deepEqual([x.fresh, x.asked], [[], true]);
});
