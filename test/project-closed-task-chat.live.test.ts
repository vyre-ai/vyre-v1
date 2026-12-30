// On a booted server: the chat of a task is open to whoever may see the task. In a closed project that leaves out everybody outside it, also one who wrote in the chat and followed it while the project was open.
import test from "node:test";
import assert from "node:assert/strict";
import { waitFor } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("a closed project closes the chats of its tasks to everyone who may not see the task", async () => {
  const w = await world();
  const d = w.d;
  try {
    const made = await ok(d, "projects.create", { type: "project", title: "Fire Carl" });
    const projectId = String(made.projectId);
    await ok(d, "projects.members.set", { projectId, principal: "usr_tess", role: "member" });
    await ok(d, "access.share", { resource: { type: "record", id: made.recordId }, subject: { kind: "person", id: "usr_mia" }, level: "use" });
    const task = async (title: string, more: object) => {
      const t = (await ok(d, "tasks.create", { title, assigned: { kind: "person", id: "usr_mia" }, ...more })).task;
      const threadId = await waitFor(async () => ((await ok(d, "tasks.get", { taskId: t.id })).task.threadId as string) || null);
      return { taskId: String(t.id), threadId };
    };
    const closed = await task("Zanzibar letter", { recordId: made.recordId });
    const held = await task("Zanzibar parcel", { recordId: made.recordId, assigned: { kind: "person", id: "usr_sana" } });
    const plain = await task("Ordinary errand", {});
    const can = (who: string, cap: string, input: Record<string, unknown>) =>
      okAs(d, who, cap, input).then(
        () => true,
        () => false,
      );
    const reads = (who: string, threadId: string) => can(who, "chat.messages.list", { threadId });

    await ok(d, "chat.post", { threadId: plain.threadId, body: "zanzibar plan" });
    for (const t of [closed, held]) {
      await ok(d, "chat.post", { threadId: t.threadId, body: "zanzibar plan" });
      assert.equal(await reads("usr_noah", t.threadId), true, "an open project's task chat is open");
    }
    await okAs(d, "usr_noah", "chat.post", { threadId: closed.threadId, body: "zanzibar, noted" });
    await okAs(d, "usr_noah", "threads.follow", { threadId: closed.threadId, mode: "follow" });

    await ok(d, "access.audience_set", { resource: { type: "record", id: made.recordId }, audience: "added" });
    await d.hooks?.pump?.();
    const wrong: string[] = [];
    const no = (what: string, bad: boolean) => {
      if (bad) wrong.push(what);
    };
    for (const t of [closed, held]) {
      const { threadId, taskId } = t;
      no("Noah sees the task", await can("usr_noah", "tasks.get", { taskId }));
      no("Noah reads it", await reads("usr_noah", threadId));
      no("Noah opens it", await can("usr_noah", "threads.get", { threadId }));
      no("Noah writes in it", await can("usr_noah", "chat.post", { threadId, body: "still here" }));
      no("Noah is handed it by its task", await can("usr_noah", "threads.start", { kind: "chat", agentIds: [], pieceId: taskId }));
      const says = await ok(d, "access.check", { principal: { kind: "person", id: "usr_noah" }, action: { level: "use" }, resource: { type: "thread", id: threadId } });
      no("the access check says yes to Noah", says.decision.effect === "allow");
      assert.equal(await reads("usr_mia", threadId), true, "Mia was added and keeps it");
      assert.equal(await reads("usr_olivia", threadId), true, "the owner keeps it");
    }
    for (const [cap, input] of [["search.query", { q: "Zanzibar" }], ["chat.history.search", { q: "zanzibar" }]] as Array<[string, Record<string, unknown>]>) {
      assert.ok(JSON.stringify(await okAs(d, "usr_olivia", cap, input)).includes(closed.threadId), cap + " finds it for the owner");
      const said = JSON.stringify(await okAs(d, "usr_noah", cap, input));
      no(cap + " finds it", said.includes(closed.threadId) || said.includes(held.threadId));
    }
    // Sana holds the task from outside, Tess has a role in the project: whatever the task answers them, its chat answers the same
    for (const who of ["usr_sana", "usr_tess"]) {
      const sees = await can(who, "tasks.get", { taskId: held.taskId });
      assert.equal(await reads(who, held.threadId), sees, who + ": the chat answers as the task does (" + sees + ")");
    }
    assert.equal(await reads("usr_noah", plain.threadId), false, "a task filed nowhere is its maker's, not a colleague's");
    assert.equal(await reads("usr_mia", plain.threadId), true, "its maker keeps it, closed project or not");
    assert.deepEqual(wrong, []);

    await ok(d, "access.audience_set", { resource: { type: "record", id: made.recordId }, audience: "space" });
    await d.hooks?.pump?.();
    assert.equal(await reads("usr_noah", closed.threadId), true, "open again with the project");
  } finally {
    await w.stop();
  }
});
