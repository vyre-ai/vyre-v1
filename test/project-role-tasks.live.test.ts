// On a booted server: who is in a project has one answer. A role in it opens its tasks and their chats, as it opens the project, its folder and its channel; without a role or a place on its page a closed project's tasks are closed, however and whenever the task was filed in it.
import test from "node:test";
import assert from "node:assert/strict";
import { waitFor } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("a role in a closed project opens its tasks and their chats, and only while it lasts", async () => {
  const w = await world();
  const d = w.d;
  try {
    const can = (who: string, cap: string, input: Record<string, unknown>) =>
      okAs(d, who, cap, input).then(
        () => true,
        () => false,
      );
    const made = await ok(d, "projects.create", { type: "project", title: "Fire Carl" });
    const projectId = String(made.projectId);
    const recordId = String(made.recordId);
    const other = await ok(d, "projects.create", { type: "project", title: "Another one" });
    const task = async (title: string, more: object) => {
      const t = (await ok(d, "tasks.create", { title, assigned: { kind: "person", id: "usr_olivia" }, ...more })).task;
      const threadId = await waitFor(
        async () => ((await ok(d, "tasks.get", { taskId: t.id })).task.threadId as string) || null,
      );
      return { title, taskId: String(t.id), threadId: String(threadId) };
    };
    const born = await task("Born in it", { recordId });
    const linked = await task("Filed later by a link", {});
    await ok(d, "tasks.links.add", { taskId: linked.taskId, recordId });
    const field = await task("Filed later by its project field", {});
    await ok(d, "tasks.update", { taskId: field.taskId, fields: { project: recordId } });
    const moved = await task("Moved from another project", { recordId: other.recordId });
    await ok(d, "tasks.links.add", { taskId: moved.taskId, recordId });
    const lone = await task("One task shared alone", { recordId });

    await ok(d, "projects.members.set", { projectId, principal: "usr_tess", role: "member" });
    await ok(d, "projects.members.set", { projectId, principal: "usr_sana", role: "reviewer" });
    await ok(d, "access.share", {
      resource: { type: "task", id: lone.taskId },
      subject: { kind: "person", id: "usr_mia" },
      level: "view",
    });
    await ok(d, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
    await d.hooks?.pump?.();

    const wrong: string[] = [];
    const want = async (
      who: string,
      yes: boolean,
      t: { title: string; taskId: string; threadId: string },
      when: string,
    ) => {
      if ((await can(who, "tasks.get", { taskId: t.taskId })) !== yes)
        wrong.push(`${when}: ${who} task "${t.title}" should be ${yes}`);
      if ((await can(who, "chat.messages.list", { threadId: t.threadId })) !== yes)
        wrong.push(`${when}: ${who} chat of "${t.title}" should be ${yes}`);
    };
    const all = [born, linked, field, moved, lone];
    for (const t of all) {
      await want("usr_olivia", true, t, "closed");
      await want("usr_tess", true, t, "closed");
      await want("usr_sana", true, t, "closed");
      await want("usr_noah", false, t, "closed");
      await want("usr_mia", t === lone, t, "closed");
    }
    if (await can("usr_mia", "projects.get", { projectId })) wrong.push("a share of one task opens the project");
    if (await can("usr_sana", "tasks.update", { taskId: born.taskId, title: "Changed by a viewer" }))
      wrong.push("a viewer changes a task");

    await ok(d, "projects.members.remove", { projectId, principal: "usr_tess" });
    for (const t of all) await want("usr_tess", false, t, "role ended");
    assert.deepEqual(wrong, []);
  } finally {
    await w.stop();
  }
});
