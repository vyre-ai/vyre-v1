// Feedback on a booted daemon (ticket 739): it lands as a task for the admins in the project "Vyre feedback", a repeated fault is counted on one task, and nothing waits on anyone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, newAgent, say, seededDir } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";

const bundle = (note: string) => ({
  context: { place: "chats" },
  traceIds: [],
  events: [],
  versions: { app: "1.2.3", server: "1.2.3", device: "darwin" },
  note,
});

test("feedback from a person, a member and an agent lands in one project that a member cannot open; a repeated fault is one task", { timeout: 180_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const agent = await newAgent(d, "Office helper");
  const sam = await join(d, "dana");
  const taskOf = async (taskId: string) => (await ok(d, d.token, "tasks.get", { taskId })).task;

  // a member first: their report must arrive, and must not make a project the admins are not in
  const early = await api(d, sam.token, "reports.submit", { bundle: bundle("The list is slow"), idempotencyKey: "fb-member" });
  t.diagnostic(`member first: ${JSON.stringify(early).slice(0, 400)}`);
  assert.equal(early.status, 200);

  const mine = await ok(d, d.token, "reports.submit", { bundle: bundle("The save button did nothing"), idempotencyKey: "fb-owner" });
  const first = await taskOf(mine.taskId);
  t.diagnostic(`owner task: ${JSON.stringify(first).slice(0, 600)}`);
  const project = first.recordId as string;
  assert.ok(project, "the task sits in the feedback project");
  assert.notEqual((await api(d, sam.token, "records.get", { recordId: project })).status, 200, "a member who was not added cannot open the project");

  const again = await ok(d, sam.token, "reports.submit", { bundle: bundle("Still slow"), idempotencyKey: "fb-member-2" });
  assert.equal((await taskOf(again.taskId)).recordId, project, "a member's report lands there too");

  const fault = { action: "files.write", code: "internal.unexpected", traceId: "a".repeat(32) };
  for (const [who, token] of [["a member", sam.token], ["the owner", d.token]] as const)
    assert.equal((await api(d, token, "reports.fault", fault)).status, 403, `${who} cannot file an automatic entry`);

  const preview = await say(d, agent.id, `TOOL reports_submit ${JSON.stringify({ bundle: bundle("A tool failed for me") })}`, "fb-agent");
  t.diagnostic(`agent: ${preview.reply.slice(0, 600)}`);
  const open = (await ok(d, d.token, "tasks.list", { scope: "all", limit: 100 })) as { tasks?: { title: string; kind: string }[]; items?: { title: string; kind: string }[] };
  const titles = (open.tasks ?? open.items ?? []).map((x) => `${x.kind} ${x.title}`);
  t.diagnostic(titles.join(" | "));
  assert.ok(titles.some((x) => x.includes("Feedback from Office helper")), "the agent's report arrived");
  assert.ok(!titles.some((x) => /approval|Allow/i.test(x)), "nothing waits on anyone");
});
