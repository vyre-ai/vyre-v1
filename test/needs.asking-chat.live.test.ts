// Open in Needs you has to lead to the chat where the agent asked, so a held email names that chat on the list and on the task read.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test("a held email says which chat it was asked in", async () => {
  const d = await boot(seededDir());
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Json> => {
    const r = await call(d, cap, { idempotencyKey: `ac-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  try {
    await connect(d);
    const agent = await newAgent(d, "Drafter");
    const box = (await ok("mail.mailbox.create", { kind: "shared", address: "hello@acme.test", title: "Hello", privacy: "space" })).mailbox;
    const project = await ok("projects.create", { type: "project", title: "Book the clinics", lead: agent.id });
    const threadId = (await ok("channels.get", { channelId: project.channelId })).channel.mainThreadId as string;
    await ok("threads.set_mode", { threadId, mode: "auto" });
    const send = { mailboxId: box.id, to: [{ address: "dana@fox.test" }], subject: "Your letter", text: "Dear Dana", idempotencyKey: "ac-send" };
    await ok("chat.post", { threadId, body: `TOOL mail_send ${JSON.stringify(send)}`, mentions: [{ kind: "agent", id: agent.id }] });
    const item = await waitFor(
      async () => {
        await d.hooks?.pump?.();
        return (await call(d, "tasks.needs_you", {})).data.items?.find((i: Json) => i.task.kind === "approve") ?? null;
      },
      40_000,
      () => hostLog(d),
    );
    assert.equal(item.task.askThreadId, threadId, "the list names the asking chat");
    assert.equal(item.task.askProjectId, project.projectId, "and the project whose main chat it is, so Home finds the goal");
    const task = (await ok("tasks.get", { taskId: item.task.id })).task;
    assert.equal(task.askThreadId, threadId, "and so does the task read");
    assert.equal(task.workingNotes?.["gate.asked_in"], undefined, "the note it is kept in is not handed out");
  } finally {
    await d.stop();
  }
});
