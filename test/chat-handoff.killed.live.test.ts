// The server is stopped in the middle of a handover from a thread for some people: asked again, the thread that was already made is taken up, not a second one beside it.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, connect, seededDir, standIn } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

// each has a server of its own, so they run side by side
describe("a handover stopped half way", { concurrency: true }, () => {
for (const [what, leaves] of [["", false], [", also when the only other person has left the chat meanwhile, and that person can not read it", true]] as const)
  test(`a handover stopped half way and asked again leaves one thread, with the job in it once${what}`, { timeout: 110_000 }, async () => {
  const dir = seededDir();
  const { child, d, gone } = await hold(dir);
  let up: Daemon | undefined;
  try {
    await connect(d);
    const mia = await join(d, "mia");
    const agent = async (name: string): Promise<string> => (await ok(d, d.token, "agents.create", { name })).agent.agentId;
    const [from, to] = [await agent("Ledger"), await agent("Pixel")];
    const { projectId } = await ok(d, d.token, "projects.create", { type: "project", title: "Shop" });
    await ok(d, d.token, "projects.members.set", { projectId, principal: mia.personId, role: "member" });
    const start = { kind: "chat", projectId, reach: "people", people: [mia.personId], agentIds: [from], title: "Few" };
    const few = (await ok(d, d.token, "threads.start", start)).thread.threadId as string;
    const job = { threadId: few, toAgentId: to, note: "cut here please", idempotencyKey: "handed-cut" };
    // by its title: the project's own main chat joins this list a moment after the project is made
    const handed = async (on: Daemon, who: string): Promise<string[]> =>
      (await ok(on, who, "threads.list_with_state", { projectId, state: "all" })).threads
        .filter((t: { title?: string }) => t.title === job.note)
        .map((t: { threadId: string }) => t.threadId);

    fs.writeFileSync(path.join(dir, "kill-at"), "handed");
    await assert.rejects(api(d, d.token, "chat.handoff", job));
    assert.equal(await gone, "SIGKILL");
    fs.rmSync(path.join(dir, "kill-at"));

    up = await boot(dir, standIn, undefined, { now: () => Date.now() });
    const left = await handed(up, d.token);
    assert.equal(left.length, 1, "it was stopped after the thread was made, or this test shows nothing");
    if (leaves) await ok(up, d.token, "threads.members.remove", { threadId: few, personId: mia.personId });
    const made = (await ok(up, d.token, "chat.handoff", job)).thread.threadId as string;
    assert.equal((await ok(up, d.token, "chat.handoff", job)).thread.threadId, made);
    for (let i = 0; i < 6; i++) await up.hooks?.pump?.();
    if (leaves) assert.deepEqual(await handed(up, mia.token), [], "it is not for somebody who left");
    for (const who of leaves ? [d.token] : [d.token, mia.token]) {
      assert.deepEqual(await handed(up, who), [made], "one thread, for each of them");
      const { messages } = await ok(up, who, "chat.messages.list", { threadId: made });
      assert.equal(messages.filter((m: { body?: string }) => m.body === job.note).length, 1, "with the job in it once");
    }
  } finally {
    child.kill("SIGKILL");
    await up?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

type Case = { what: string; let_in: "mia" | "sam"; words: boolean; leaves: boolean; suspended?: true };
const CASES: Case[] = [
  { what: "somebody was added to the half-made thread and words were written there: nothing is lost, and the job joins them", let_in: "sam", words: true, leaves: false },
  { what: "somebody who was let in has left, and words were written there: the words stay, the job joins them, and that person can not read it", let_in: "mia", words: true, leaves: true },
  { what: "somebody who was let in has left, and nobody wrote: the same thread is used, without that person", let_in: "mia", words: false, leaves: true },
  { what: "somebody who was let in is suspended: the first new try works, the words stay, and that person can not read it", let_in: "mia", words: true, leaves: false, suspended: true },
];
for (const c of CASES)
  test(`a handover stopped half way and asked again: ${c.what}`, { timeout: 110_000 }, async () => {
    const dir = seededDir();
    const { child, d, gone } = await hold(dir);
    let up: Daemon | undefined;
    try {
      await connect(d);
      const people = { mia: await join(d, "mia"), sam: await join(d, "sam") };
      const agent = async (name: string): Promise<string> => (await ok(d, d.token, "agents.create", { name })).agent.agentId;
      const [from, to] = [await agent("Ledger"), await agent("Pixel")];
      const { projectId } = await ok(d, d.token, "projects.create", { type: "project", title: "Shop" });
      for (const p of Object.values(people)) await ok(d, d.token, "projects.members.set", { projectId, principal: p.personId, role: "member" });
      const start = { kind: "chat", projectId, reach: "people", people: [people.mia.personId], agentIds: [from], title: "Few" };
      const few = (await ok(d, d.token, "threads.start", start)).thread.threadId as string;
      const job = { threadId: few, toAgentId: to, note: "cut here please", idempotencyKey: "handed-cut" };
      fs.writeFileSync(path.join(dir, "kill-at"), "handed");
      await assert.rejects(api(d, d.token, "chat.handoff", job));
      assert.equal(await gone, "SIGKILL");
      fs.rmSync(path.join(dir, "kill-at"));

      up = await boot(dir, standIn, undefined, { now: () => Date.now() });
      const on = up;
      const all = (await ok(on, d.token, "threads.list_with_state", { projectId, state: "all" })).threads as { threadId: string; title?: string }[];
      const half = all.filter((t) => t.title === job.note).map((t) => t.threadId);
      assert.equal(half.length, 1, "it was stopped after the thread was made, or this test shows nothing");
      await ok(on, d.token, "threads.members.add", { threadId: half[0], personId: people[c.let_in].personId });
      if (c.words) await ok(on, d.token, "chat.post", { threadId: half[0], body: "Do not lose this", idempotencyKey: "words" });
      if (c.leaves) await ok(on, d.token, "threads.members.remove", { threadId: few, personId: people.mia.personId });
      if (c.suspended) await ok(on, d.token, "members.suspend", { personId: people.mia.personId });

      const reads = async (who: string): Promise<number> => (await api(on, who, "chat.messages.list", { threadId: half[0] })).status;
      const could = { mia: await reads(people.mia.token), sam: await reads(people.sam.token) };
      const made = (await ok(on, d.token, "chat.handoff", job)).thread.threadId as string;
      assert.equal((await ok(on, d.token, "chat.handoff", job)).thread.threadId, made, "asked a third time, the same one");
      for (let i = 0; i < 6; i++) await on.hooks?.pump?.();
      assert.equal(made, half[0], "the thread that was already made");
      const said = async (threadId: string): Promise<string[]> =>
        (await ok(on, d.token, "chat.messages.list", { threadId })).messages.map((m: { body?: string }) => m.body);
      assert.equal((await said(made)).filter((b) => b === job.note).length, 1, "the job is there once");
      if (c.words) assert.equal((await said(half[0]!)).filter((b) => b === "Do not lose this").length, 1, "what was written is still there");
      if (c.leaves || c.suspended) assert.notEqual(await reads(people.mia.token), 200, "who left or is suspended can not read the job");
      else assert.deepEqual({ mia: await reads(people.mia.token), sam: await reads(people.sam.token) }, { ...could, mia: 200 }, "the chat's people read the job, and who was added reads what they could before");
    } finally {
      child.kill("SIGKILL");
      await up?.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
