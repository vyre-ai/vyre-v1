// An agent proposes to move a file out of a project, the project is closed, and only then a person accepts: the file stays. While the project is open the same yes moves it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, newAgent, say, seededDir } from "./memory-live-kit.ts";

test("accepting a proposed move never takes a file out of a closed project", { timeout: 180_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ok = async (cap: string, input: Record<string, unknown>) => {
    const r = await call(d, cap, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  await connect(d);
  const agent = await newAgent(d, "Tidy helper");
  const project = async (title: string): Promise<{ recordId: string; folderId: string }> => {
    const { projectId } = await ok("projects.create", { type: "project", title, idempotencyKey: `ca-${title}` });
    for (let i = 0; i < 160; i++) {
      await d.hooks?.pump?.();
      const { project: p } = await ok("projects.get", { projectId });
      if (p.folderId) return { recordId: p.recordId, folderId: p.folderId };
      await new Promise((r) => setTimeout(r, 125));
    }
    return assert.fail(`${title} never got a folder`);
  };
  const from = await project("Zebra");
  const to = await project("Openone");
  for (const id of [from.folderId, to.folderId])
    await ok("access.share", { resource: { type: "folder", id }, subject: { kind: "agent", id: agent.id }, level: "edit", idempotencyKey: `ca-share-${id}` });
  await ok("files.folder.settings", { folderId: from.folderId, reviewChanges: true });
  const write = async (name: string): Promise<string> =>
    (await ok("files.create", { folderId: from.folderId, name, content: { text: "the wages" }, idempotencyKey: `ca-${name}` })).file.fileId;
  const lies = async (fileId: string): Promise<string> => (await ok("files.get", { fileId })).file.folderId;
  const byAgent = async (tool: string, input: Record<string, unknown>, key: string): Promise<void> => {
    const { reply } = await say(d, agent.id, `TOOL ${tool} ${JSON.stringify(input)}`, key);
    assert.match(reply, /TOOL RESULT ok/, reply);
  };
  const waiting = async (): Promise<string> => {
    const { changesets } = await ok("changesets.list", { folderId: from.folderId, state: "open" });
    assert.equal(changesets.length, 1);
    return changesets[0].changesetId ?? changesets[0].id;
  };
  const names = async (folderId: string): Promise<string[]> =>
    ((await ok("files.list", { folder: folderId })).files as { name: string }[]).map((f) => f.name).sort();

  const plain = await write("plain.md");
  const old = await write("old.md");
  const gone = await write("gone.md");
  await byAgent("files_delete", { fileId: gone }, "ca-delete");
  await byAgent("files_move", { fileId: plain, toFolderId: to.folderId }, "ca-move");
  await byAgent("files_rename", { fileId: old, name: "new.md" }, "ca-rename");
  await byAgent("files_create", { folderId: from.folderId, name: "made.md", content: { text: "made" } }, "ca-make");
  assert.deepEqual([await names(from.folderId), await names(to.folderId)], [["gone.md", "old.md", "plain.md"], []], "a proposal changes nothing");
  const first = await ok("changesets.approve", { changesetId: await waiting(), idempotencyKey: "ca-yes-one" });
  assert.equal(first.approved, true);
  assert.deepEqual([await names(from.folderId), await names(to.folderId)], [["made.md", "new.md"], ["plain.md"]], "while the project is open the yes does all four");

  const secret = await write("secret.md");
  await byAgent("files_move", { fileId: secret, toFolderId: to.folderId }, "ca-two");
  const changesetId = await waiting();
  await ok("access.audience_set", { resource: { type: "record", id: from.recordId }, audience: "added", idempotencyKey: "ca-close" });
  const second = await ok("changesets.approve", { changesetId, idempotencyKey: "ca-yes-two" });
  assert.equal(second.approved, false);
  assert.equal(second.conflicts.length, 1);
  assert.equal(await lies(secret), from.folderId, "it stays in the closed project");
});
