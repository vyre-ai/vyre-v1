// A person's word goes along with the work, on a booted daemon shaped like the desktop app's own. They press an answer, a helper does part of the job and its report wakes the agent, a wait ends after a restart: the agent goes
// on working on their computer and asks nothing. Work that began with somebody else stays theirs, through a helper too. The proof is the server's own (engine.turn.asked_by), not a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clock, hostLog, waitFor } from "./memory-live-kit.ts";
import { again, call, goesOn, ok, ownComputer, rewrite } from "./support/own-computer.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const tool = (cap: string, input: Record<string, unknown>): string => `TOOL ${cap} ${JSON.stringify(input)}`;
const run = (command: string, key: string): string => tool("terminal_run", { command, idempotencyKey: key });

interface Said {
  threadId: string;
  body: string;
}
/** Every tool answer of the agents, in all chats, helpers' chats included. */
async function said(d: Daemon, token: string): Promise<Said[]> {
  await d.hooks?.pump?.();
  const out: Said[] = [];
  const all: unknown[] = [];
  seen.set(d, all);
  const listed = ((await call(d, token, "threads.list", { kind: ["chat", "helper"], limit: 50 })).data.threads ??
    []) as Array<{ threadId: string }>;
  const tasks = ((await call(d, token, "tasks.list", { scope: "all", limit: 50 })).data.tasks ?? []) as Array<{
    threadId?: string;
    title?: string;
    state?: string;
  }>;
  all.push(tasks.map((t) => [t.title, t.state, t.threadId]));
  const chats = [...new Set([...listed.map((t) => t.threadId), ...tasks.flatMap((t) => t.threadId ?? [])])];
  for (const threadId of chats)
    for (const m of ((await call(d, token, "chat.messages.list", { threadId })).data.messages ?? []) as Array<{
      body?: string;
      author?: unknown;
    }>) {
      all.push([threadId, m.author, m.body?.slice(0, 400)]);
      if ((m.body ?? "").startsWith("TOOL RESULT")) out.push({ threadId, body: m.body! });
    }
  return out;
}
const answer = (d: Daemon, token: string, has: RegExp): Promise<Said> =>
  waitFor(
    async () => (await said(d, token)).find((x) => has.test(x.body)) ?? null,
    60_000,
    () => `${JSON.stringify(seen.get(d), null, 1).slice(-6000)}\n${hostLog(d).slice(-2500)}`,
  );
const seen = new WeakMap<Daemon, unknown[]>();
async function closeAll(d: Daemon, token: string): Promise<void> {
  const open = (await ok(d, token, "terminal.list", { section: "personal" })).terminals as Array<{
    terminalId: string;
  }>;
  for (const t of open) await ok(d, token, "terminal.close", { terminalId: t.terminalId });
}

test("an answer they pressed, a helper's report and a wait that ends after a restart all go on as the person's own work", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-carried-"));
  const model = goesOn(run("echo after-helper", "after-helper"));
  let { d, token } = await ownComputer(dir, model);
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help." })).agent.agentId as string;
    await ok(d, token, "agents.set_chief", { agentId: agentId }); // only the person's own Assistant works on their computer
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread
      .threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });

    // an option the agent offered, pressed
    await ok(d, token, "chat.post", { threadId, body: run("echo pressed-it", "pressed"), idempotencyKey: "pick_1" });
    assert.match((await answer(d, token, /pressed-it/)).body, /TOOL RESULT ok/);

    // one prompt: a helper works on the computer, and when its report is back the agent goes on there
    await ok(d, token, "chat.post", {
      threadId,
      body: tool("sub_task_model", {
        threadId,
        title: "Look",
        instruction: run("echo by-helper", "by-helper"),
        idempotencyKey: "h1",
      }),
    });
    const helper = await answer(d, token, /by-helper/);
    assert.match(helper.body, /TOOL RESULT ok/, helper.body);
    assert.notEqual(helper.threadId, threadId, "the helper did it, in its own chat");
    const after = await answer(d, token, /after-helper|did not begin/);
    assert.match(after.body, /TOOL RESULT ok/, after.body);
    assert.equal(after.threadId, threadId);

    // it waits, the server restarts, and the wait ends: the same work
    await ok(d, token, "chat.post", {
      threadId,
      body: tool("wait_for", {
        on: { at: clock.t + 3_600_000 },
        note: run("echo after-restart", "after-restart"),
        idempotencyKey: "w1",
      }),
    });
    await answer(d, token, /runId|run_/);
    await closeAll(d, token);
    await d.stop();
    ({ d, token } = await again(dir, model));
    clock.t += 2 * 3_600_000;
    const late = await answer(d, token, /after-restart|did not begin/);
    assert.match(late.body, /TOOL RESULT ok/, late.body);
    assert.equal(
      (await said(d, token)).some((x) => /did not begin/.test(x.body)),
      false,
      "never stopped on the way",
    );
    await closeAll(d, token);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a task and a goal they set up are their word too, also when an agent made the task because they asked", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-carried-"));
  const { d, token } = await ownComputer(dir, goesOn(run("echo on-it", "on-it"), /tidy/i, true));
  try {
    const make = async (name: string): Promise<string> =>
      (await ok(d, token, "agents.create", { name, role: "You help." })).agent.agentId as string;
    const [ada, bo] = [await make("Ada"), await make("Bo")];
    for (const agentId of [ada, bo]) await ok(d, token, "agents.set_chief", { agentId }); // only the person's own Assistant works on their computer
    const ran = async (n: number): Promise<Said[]> =>
      waitFor(
        async () =>
          ((l) => (l.length >= n ? l : null))((await said(d, token)).filter((x) => /on-it|did not begin/.test(x.body))),
        60_000,
        () => `${JSON.stringify(seen.get(d), null, 1).slice(-6000)}\n${hostLog(d).slice(-2500)}`,
      );
    await ok(d, token, "tasks.create", { title: "Tidy the folder", assigned: { kind: "agent", id: ada } });
    await ran(1);
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [ada] })).thread.threadId as string;
    await ok(d, token, "chat.post", {
      threadId,
      body: tool("tasks_create", { title: "Tidy the desk", assigned: { kind: "agent", id: bo }, idempotencyKey: "t2" }),
    });
    await ran(2);
    await ok(d, token, "goals.create", {
      title: "Tidy everything",
      outcome: "All is tidy",
      leadAgentId: ada,
      finish: { kind: "owner", line: "It is tidy" },
      deadline: clock.t + 5 * 86_400_000,
    });
    for (const x of await ran(3)) assert.match(x.body, /TOOL RESULT ok/, x.body);
    await closeAll(d, token);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("work that somebody else began runs nothing on the computer, through a helper and its report too", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-carried-"));
  const mark = path.join(dir, "got-in");
  const { d, token } = await ownComputer(dir, goesOn(run(`touch ${mark}`, "in-2")));
  try {
    const agentId = (await ok(d, token, "agents.create", { name: "Ada", role: "You help." })).agent.agentId as string;
    await ok(d, token, "agents.set_chief", { agentId: agentId }); // only the person's own Assistant works on their computer
    const { routineId } = (
      await ok(d, token, "agents.routine.save", {
        agentId,
        title: "Mail",
        cron: "0 2 * * *",
        prompt: "Look at the mail.",
      })
    ).routine as { routineId: string };
    await ok(d, token, "agents.routine.run_now", { agentId, routineId });
    const threadId = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const list = ((await call(d, token, "threads.list", { kind: ["chat"], limit: 50 })).data.threads ??
          []) as Array<{ threadId: string; title?: string }>;
        return list.find((t) => t.title === "Mail")?.threadId ?? null;
      },
      60_000,
      () => hostLog(d),
    );
    // somebody else's words stand in the routine now
    const theirs = tool("sub_task_model", {
      threadId,
      title: "Look",
      instruction: run(`touch ${mark}`, "in-1"),
      idempotencyKey: "h1",
    });
    assert.ok(rewrite(dir, routineId, theirs), "the routine is on disk");
    await ok(d, token, "agents.routine.run_now", { agentId, routineId });
    await waitFor(
      async () => ((await said(d, token)).filter((x) => /did not begin/.test(x.body)).length >= 2 ? true : null),
      60_000,
      () => hostLog(d),
    );
    const where = (await said(d, token)).filter((x) => /did not begin/.test(x.body)).map((x) => x.threadId);
    assert.ok(
      where.includes(threadId) && where.some((t) => t !== threadId),
      "the helper was not let in, nor the agent its report woke",
    );
    assert.equal(fs.existsSync(mark), false, "nothing ran");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
