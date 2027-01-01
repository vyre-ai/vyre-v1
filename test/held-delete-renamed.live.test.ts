// A held delete on a running Vyre: the thing is renamed while the card waits, and the yes deletes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

interface Msg {
  author?: { kind?: string };
  body?: string;
}
interface Hold {
  taskId: string;
  capName: string;
}
let n = 0;
/** What the stand-in does when it is woken with the answer: a real model goes on with its work, the stand-in needs to be told. */
let goesOnWith = "";
const goesOn: typeof standIn = async (...a) => {
  const s = await standIn(...a);
  return {
    ...s,
    send: (input) =>
      s.send(
        goesOnWith === "" || String(input.trigger?.body ?? "").includes("TOOL ")
          ? input
          : ({ ...input, trigger: { ...input.trigger, body: goesOnWith } } as typeof input),
      ),
  };
};
const deletes = (ids: string[]): string =>
  ids
    .map((recordId) => `TOOL records_delete ${JSON.stringify({ type: "contact", recordId, idempotencyKey: `d-${recordId}` })}`)
    .join("\n");
async function ok<T>(d: Daemon, cap: string, input: Record<string, unknown>): Promise<T> {
  const r = await call(d, cap, { idempotencyKey: `md-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
  return r.data as T;
}
const holds = async (d: Daemon): Promise<Hold[]> =>
  (await ok<{ holds: Hold[] }>(d, "gate.holds.list", { states: ["held"] })).holds;

interface Job {
  threadId: string;
  ids: string[];
  gone(): Promise<number>;
  results(): Promise<string[]>;
}
/** An agent that may delete contacts, a chat in Auto with it, and `count` contacts. */
async function world(d: Daemon, count: number): Promise<Job & { post(from: number, to: number): Promise<void> }> {
  const agent = await newAgent(d, "Sweeper");
  const roles = (
    await ok<{ roles: { id: string; name: string; builtIn?: boolean }[] }>(d, "access.roles.list", {})
  ).roles;
  const member = roles.find((r) => r.builtIn && /member/i.test(r.name));
  const { role } = await ok<{ role: { id: string; permissions: string[] } }>(d, "access.roles.create", {
    name: "Sweeper",
    cloneFrom: member?.id,
    assignableToAgents: true,
  });
  const permissions = [...new Set([...role.permissions, "records.edit", "records.delete"])];
  const { previewHash } = await ok<{ previewHash: string }>(d, "access.roles.preview", {
    roleId: role.id,
    permissions,
  });
  await ok(d, "access.roles.apply", { roleId: role.id, permissions, previewHash });
  await ok(d, "access.roles.assign", { subject: { kind: "agent", id: agent.id }, roleId: role.id });
  const { thread } = await ok<{ thread: { threadId: string } }>(d, "chat.start", { kind: "chat", agentIds: [agent.id] });
  const threadId = thread.threadId;
  await ok(d, "threads.set_mode", { threadId, mode: "auto" });
  const ids: string[] = [];
  for (let i = 0; i < count; i++)
    ids.push(
      (await ok<{ record: { id: string } }>(d, "records.create", { type: "contact", fields: { name: `C${i}` } })).record
        .id,
    );
  return {
    threadId,
    ids,
    async gone() {
      let g = 0;
      for (const recordId of ids) {
        const r = await call(d, "records.get", { type: "contact", recordId });
        if (r.status !== 200 || (r.data as { record?: { deletedAt?: unknown } }).record?.deletedAt) g++;
      }
      return g;
    },
    async results() {
      const { messages } = await ok<{ messages: Msg[] }>(d, "chat.messages.list", { threadId });
      return messages
        .filter((m) => m.author?.kind === "agent" && m.body?.startsWith("TOOL RESULT"))
        .map((m) => m.body ?? "");
    },
    async post(from, to) {
      await ok(d, "chat.post", { threadId, body: deletes(ids.slice(from, to)), mentions: [{ kind: "agent", id: agent.id }] });
    },
  };
}
async function running(fn: (d: Daemon) => Promise<void>): Promise<void> {
  goesOnWith = "";
  const dir = seededDir();
  const d = await boot(dir, goesOn);
  try {
    await connect(d);
    await fn(d);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const oneQuestion = (d: Daemon): Promise<Hold> =>
  waitFor(async () => {
    await d.hooks?.pump?.();
    return (await holds(d))[0] ?? null;
  });
const ended = (d: Daemon, w: Job): Promise<string> =>
  waitFor(async () => {
    await d.hooks?.pump?.();
    return (await w.results()).at(-1) ?? null;
  });

test("a yes after the thing was renamed deletes nothing and closes the question", () =>
  running(async (d) => {
    const w = await world(d, 1);
    await ok(d, "threads.set_mode", { threadId: w.threadId, mode: "ask" });
    await w.post(0, 1);
    const hold = await oneQuestion(d);
    const card = await ok<{ task: { title: string; blocks: { data?: { gone?: string } }[] } }>(d, "tasks.get", { taskId: hold.taskId });
    assert.equal(card.task.blocks.map((b) => b.data?.gone).find(Boolean), "C0", JSON.stringify(card.task));
    await ok(d, "records.update", { type: "contact", recordId: w.ids[0]!, patch: { name: "Biggest client" } });
    const yes = await call(d, "tasks.act", { taskId: hold.taskId, action: "approve", idempotencyKey: "yes-after-rename" });
    assert.notEqual(yes.status, 200, JSON.stringify(yes.data));
    assert.match(JSON.stringify(yes.data), /Biggest client/);
    assert.equal(await w.gone(), 0);
    assert.deepEqual(await holds(d), []);
  }));
