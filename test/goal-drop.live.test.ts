// On a running Vyre: a file its owner drops into the chat of a goal is kept in the folder of that goal, and a goal of a project has its folder in that project, not among somebody's own files.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { ok } from "./support/turn-kit.ts";

interface Folder {
  files: { name: string }[];
  folders: { name: string; folderId: string }[];
}

test("a file dropped into the chat of a goal is kept in its folder in the project", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() });
  try {
    await connect(d);
    const agent = await newAgent(d, "Writer");
    const { projectId } = await ok<{ projectId: string }>(d, "projects.create", { type: "project", title: "New website" });
    const { goal } = await ok<{ goal: { id: string; threadId: string } }>(d, "goals.create", {
      title: "Win the lab",
      projectId,
      deadline: Date.now() + 4 * 86_400_000,
      leadAgentId: agent.id,
      finish: { kind: "checklist", line: "Sent", items: [{ id: "a", text: "Mail sent" }] },
    });
    const { folderId } = await ok<{ folderId: string }>(d, "goals.folder", { goalId: goal.id });
    const list = (folder: string): Promise<Folder> => ok<Folder>(d, "files.list", { folder });
    const place = await ok<{ project: { folderId: string } }>(d, "projects.get", { projectId });
    const goals = (await list(place.project.folderId)).folders.find((f) => f.name === "Goals");
    assert.ok(goals, "the project has a Goals folder");
    assert.deepEqual((await list(goals.folderId)).folders.map((f) => f.folderId), [folderId]);

    const { roots } = await ok<{ roots: { key: string; folderId: string }[] }>(d, "files.tree", {});
    const mine = roots.find((r) => r.key === "personal")!.folderId;
    const made = await ok<{ file: { fileId: string } }>(d, "files.create", { folderId: mine, name: "brief.txt", content: { text: "hello" } });
    await ok(d, "chat.post", { threadId: goal.threadId, body: "Here is the brief", attachments: [made.file.fileId] });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await list(folderId)).files.some((f) => f.name === "brief.txt") ? true : null;
    });
  } finally {
    await d.stop();
  }
});
