// On a booted server: an archived project can only be read. Everybody who had access still reads its chats, tasks and files, nobody writes, and bringing it back opens it as it was.
import test from "node:test";
import assert from "node:assert/strict";
import { waitFor } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("an archived project is read and not written, and comes back as it was", async () => {
  const w = await world();
  const d = w.d;
  try {
    const agentId = String((await ok(d, "agents.create", { name: "Scribe", role: "Takes notes" })).agent.agentId);
    const make = async (title: string) => {
      const p = await ok(d, "projects.create", { type: "project", title });
      const projectId = String(p.projectId);
      await ok(d, "projects.members.set", { projectId, principal: "usr_mia", role: "member" });
      const got = (await ok(d, "projects.get", { projectId })).project;
      const task = (
        await ok(d, "tasks.create", {
          title: title + " task",
          recordId: p.recordId,
          assigned: { kind: "person", id: "usr_mia" },
        })
      ).task;
      const taskChat = await waitFor(
        async () => ((await ok(d, "tasks.get", { taskId: task.id })).task.threadId as string) || null,
      );
      const chat = (
        await ok(d, "threads.start", { kind: "chat", agentIds: [agentId], projectId, title: title + " chat" })
      ).thread.threadId as string;
      const file = (
        await ok(d, "files.create", {
          folderId: got.folderId,
          name: "plan.md",
          kind: "markdown",
          content: { text: "one" },
        })
      ).file;
      return {
        projectId,
        recordId: String(p.recordId),
        folderId: String(got.folderId),
        taskId: String(task.id),
        taskChat,
        chat,
        fileId: String(file.fileId),
      };
    };
    const a = await make("Harbour");
    const b = await make("Lantern");
    const said = async (who: string, cap: string, input: Record<string, unknown>): Promise<string> =>
      okAs(d, who, cap, input).then(
        () => "yes",
        (e: unknown) => String((e as Error).message).replace(/"traceId":"\w+",?/g, ""),
      );
    const writes = (p: typeof a): Array<[string, Record<string, unknown>]> => [
      ["chat.post", { threadId: p.chat, body: "hello" }],
      ["chat.post", { threadId: p.taskChat, body: "hello" }],
      ["threads.start", { kind: "chat", agentIds: [agentId], projectId: p.projectId, title: "another" }],
      ["tasks.create", { title: "more work", recordId: p.recordId, assigned: { kind: "person", id: "usr_mia" } }],
      ["tasks.update", { taskId: p.taskId, title: "renamed" }],
      ["files.write", { fileId: p.fileId, content: { text: "two" } }],
      ["files.create", { folderId: p.folderId, name: "more.md", kind: "markdown", content: { text: "x" } }],
      ["files.folder.create", { parentId: p.folderId, name: "deeper" }],
      ["forum.post", { place: "project", projectId: p.projectId, body: "news" }],
      ["projects.set", { projectId: p.projectId, health: "risk" }],
    ];
    const reads = (p: typeof a): Array<[string, Record<string, unknown>]> => [
      ["projects.get", { projectId: p.projectId }],
      ["chat.messages.list", { threadId: p.chat }],
      ["chat.messages.list", { threadId: p.taskChat }],
      ["tasks.get", { taskId: p.taskId }],
      ["files.get", { fileId: p.fileId }],
      ["threads.mark_read", { threadId: p.chat }],
    ];
    const all = async (list: Array<[string, Record<string, unknown>]>, who: string): Promise<string[]> => {
      const out: string[] = [];
      for (const [cap, input] of list) out.push(`${cap} ${await said(who, cap, input)}`);
      return out;
    };
    const every = (list: Array<[string, Record<string, unknown>]>, answer: string) =>
      list.map(([cap]) => `${cap} ${answer}`);
    const ARCHIVED = /archived, so it can only be read/;

    const before = await all(writes(b), "usr_olivia");
    assert.deepEqual(before, every(writes(b), "yes"), "each of these is a real write");
    const memberBefore = await all(writes(b), "usr_mia");
    const readBefore = await all(reads(a), "usr_mia");

    // a reply is named by its own number, not by its chat
    const failed = (chat: string, turnId: string): string => {
      d.db!.run(
        `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, engine, model, placement, state, trace_id, qseq, started_at, tokens_in, tokens_out, cost_micros)
         SELECT ?, ?, agent_id, 'usr_olivia', engine, model, placement, 'failed', 'x', 9001, 1, 0, 0, 0 FROM engine_turns LIMIT 1`,
        turnId,
        chat,
      );
      return turnId;
    };
    await waitFor(
      async () =>
        (d.db!.all("SELECT 1 FROM sqlite_master WHERE name = 'engine_turns'").length &&
          d.db!.all("SELECT 1 FROM engine_turns LIMIT 1").length) ||
        null,
    );
    const [inA, inB] = [failed(a.chat, "trn_failedinaaa1"), failed(b.chat, "trn_failedinbbb1")];
    const retries = () => d.db!.all("SELECT 1 FROM engine_turns WHERE retry_of = ?", inA).length;

    await ok(d, "projects.archive", { projectId: a.projectId });
    await d.hooks?.pump?.();
    for (const cap of ["engine.turn.retry", "engine.turn.fallback"])
      assert.match(
        await said("usr_olivia", cap, {
          turnId: inA,
          ...(cap.endsWith("fallback") ? { kind: "switch_model", to: "claude-haiku-4-5" } : {}),
        }),
        ARCHIVED,
        cap + " writes in the archived project",
      );
    assert.equal(retries(), 0);
    assert.equal(
      await said("usr_olivia", "engine.turn.retry", { turnId: inB }),
      "yes",
      "in another project it goes on",
    );
    for (const line of await all(writes(a), "usr_olivia")) assert.match(line, ARCHIVED, "the owner wrote: " + line);
    assert.ok(
      memberBefore.filter((x) => x.endsWith(" yes")).length > 5,
      "a member writes in it before: " + memberBefore.join("; "),
    );
    for (const [i, line] of (await all(writes(a), "usr_mia")).entries())
      if (memberBefore[i]!.endsWith(" yes")) assert.match(line, ARCHIVED, "a member wrote: " + line);
      else assert.doesNotMatch(line, / yes$/, "a member got more than before: " + line);
    assert.deepEqual(await all(reads(a), "usr_mia"), readBefore, "who could read still reads");
    assert.deepEqual(readBefore, every(reads(a), "yes"));
    assert.deepEqual(
      await all(writes(b).slice(0, 2), "usr_olivia"),
      every(writes(b).slice(0, 2), "yes"),
      "another project goes on",
    );

    await ok(d, "projects.unarchive", { projectId: a.projectId });
    assert.deepEqual(await all(writes(a), "usr_olivia"), every(writes(a), "yes"), "back as it was");
    assert.deepEqual(await all(writes(a), "usr_mia"), memberBefore, "and for a member too");
    assert.equal(await said("usr_olivia", "engine.turn.retry", { turnId: inA }), "yes");
  } finally {
    await w.stop();
  }
});

test("somebody outside a closed project that is archived can not tell its chats and work from ones that do not exist", async () => {
  const w = await world();
  const d = w.d;
  try {
    const p = await ok(d, "projects.create", { type: "project", title: "Quiet" });
    const projectId = String(p.projectId);
    await d.hooks?.pump?.();
    await ok(d, "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
    await d.hooks?.pump?.();
    const agentId = String((await ok(d, "agents.create", { name: "Scribe", role: "Takes notes" })).agent.agentId);
    const threadId = String(
      (await ok(d, "threads.start", { kind: "chat", agentIds: [agentId], projectId, title: "Quiet chat" })).thread
        .threadId,
    );
    const task = (
      await ok(d, "tasks.create", {
        title: "Quiet task",
        recordId: p.recordId,
        assigned: { kind: "person", id: "usr_olivia" },
      })
    ).task;
    const taskId = String(task.id);
    const taskChat = await waitFor(
      async () => ((await ok(d, "tasks.get", { taskId })).task.threadId as string) || null,
    );
    const folderId = String((await ok(d, "projects.get", { projectId })).project.folderId);
    const fileId = String(
      (await ok(d, "files.create", { folderId, name: "quiet.md", kind: "markdown", content: { text: "one" } })).file
        .fileId,
    );
    const none = (id: string): string => id.slice(0, 4) + "0".repeat(id.length - 4);
    const said = async (cap: string, input: Record<string, unknown>, id: string): Promise<string> =>
      (
        await okAs(d, "usr_noah", cap, input).then(
          (x: unknown) => "yes " + JSON.stringify(x),
          (e: unknown) => String((e as Error).message),
        )
      )
        .replaceAll(id, "ID")
        .replace(/"(traceId|requestId)":"\w+",?/g, "");
    /** Every call whose answer, for somebody outside, is not the one for a made-up number, or that says yes. */
    const differs = async (): Promise<string[]> => {
      const chat = (id: string): Array<[string, (id: string) => Record<string, unknown>, string]> => [
        ["chat.post", (x) => ({ threadId: x, body: "hello" }), id],
        ["threads.rename", (x) => ({ threadId: x, title: "Mine" }), id],
        ["threads.mark_read", (x) => ({ threadId: x }), id],
        ["chat.messages.list", (x) => ({ threadId: x }), id],
      ];
      const asks: Array<[string, (id: string) => Record<string, unknown>, string]> = [
        ...chat(threadId),
        ...chat(taskChat),
        ["tasks.update", (x) => ({ taskId: x, title: "Mine" }), taskId],
        ["tasks.complete", (x) => ({ taskId: x }), taskId],
        ["tasks.get", (x) => ({ taskId: x }), taskId],
        [
          "tasks.create",
          (x) => ({ title: "Mine", recordId: x, assigned: { kind: "person", id: "usr_noah" } }),
          String(p.recordId),
        ],
        ["files.get", (x) => ({ fileId: x }), fileId],
        ["files.write", (x) => ({ fileId: x, content: { text: "two" } }), fileId],
        ["files.create", (x) => ({ folderId: x, name: "more.md", kind: "markdown", content: { text: "x" } }), folderId],
        ["files.folder.create", (x) => ({ parentId: x, name: "deeper" }), folderId],
      ];
      const out: string[] = [];
      for (const [cap, input, id] of asks) {
        const real = await said(cap, input(id), id);
        const made = await said(cap, input(none(id)), none(id));
        if (real !== made || real.startsWith("yes"))
          out.push(cap + ": real " + real.slice(0, 260) + " / made up " + made.slice(0, 260));
      }
      return out;
    };
    const open = await differs();
    await ok(d, "projects.archive", { projectId });
    await d.hooks?.pump?.();
    await assert.rejects(
      ok(d, "chat.post", { threadId, body: "hello" }),
      /archived, so it can only be read/,
      "the owner is told why",
    );

    assert.deepEqual({ open, archived: await differs() }, { open: [], archived: [] });
  } finally {
    await w.stop();
  }
});
