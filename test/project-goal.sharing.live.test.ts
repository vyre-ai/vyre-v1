import path from "node:path";
import { DatabaseSync } from "node:sqlite";
// A person taken off a project can not share, open up or give away the folders and the chat of a goal they made there, nor put a new file in Goals, also not through an automation they made before. Booted daemon, three people.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import { join, type As, type Data } from "./project-goal-kit.ts";

for (const closed of [true, false])
  test(`sharing a goal\x27s folders after being taken off ${closed ? "a closed" : "an open"} project`, async () => {
    const dir = seededDir();
    const d = await boot(dir);
    try {
      await connect(d);
      const bea = await join(d, "bea");
      const cal = await join(d, "cal");
      const agent = await newAgent(d, "Juno");
      const made = await call(d, "projects.create", { type: "project", title: "Website", idempotencyKey: "pgh-project" });
      const projectId = (made.data.projectId ?? made.data.project?.projectId) as string;
      const warm = { title: "warm up", finish: { kind: "owner", line: "warm up" }, deadline: Date.now() + 86_400_000, leadAgentId: agent.id };
      const beaId = (await bea("goals.create", warm)).data.goal.owner as string;
      const calId = (await cal("goals.create", warm)).data.goal.owner as string;
      await call(d, "projects.members.set", { projectId, principal: beaId, role: "lead", idempotencyKey: "pgh-bea" });
      const added = await bea("goals.create", { ...warm, projectId, title: "Launch" });
      assert.equal(added.status, 200, added.body);
      const goalId = added.data.goal.id as string;
      if (added.data.goal.status === "draft") assert.equal((await bea("goals.confirm", { goalId })).status, 200);
      const { folderId, threadId } = (await bea("goals.get", { goalId })).data.goal;
      const goalsId = (await call(d, "files.folder.get", { folderId })).data.folder.parentId as string;
      const own = (await bea("files.tree", {})).data.roots!.find((r) => r.key === "personal")!.folderId;

      const give = (resource: { type: string; id: string }): Array<[string, Record<string, unknown>]> => [
        ["access.share", { resource, subject: { kind: "person", id: calId }, level: "view" }],
        ["access.make_owner", { resource, personId: calId }],
      ];
      const folderActs = (id: string): Array<[string, Record<string, unknown>]> => [
        ["access.audience_set", { resource: { type: "folder", id }, audience: "space" }],
        ...give({ type: "folder", id }),
        ["files.folder.settings", { folderId: id, reviewChanges: true }],
      ];
      // what a person who leads the project may do, so that a refusal below is the rule and not a wrong call
      const share = await bea("access.share", { resource: { type: "folder", id: goalsId }, subject: { kind: "person", id: calId }, level: "view" });
      assert.equal(share.status, 200, share.body);
      assert.equal((await bea("files.create", { folderId: goalsId, name: "before.txt", content: { text: "x" }, mime: "text/plain" })).status, 200);
      // while they lead: two more goals, their folders moved deeper (below a folder in Goals, and below a folder of their own), and a file in Goals they delete
      const under = async (parentId: string, name: string): Promise<string> => (await bea("files.folder.create", { parentId, name })).data.folder.folderId as string;
      const sub = await under(goalsId, "Sub");
      const outer = await under(own, "Outer");
      const moved: string[] = [];
      const holders: string[] = [];
      for (const [title, above] of [["Deep", await under(sub, "Deeper")], ["Away", await under(outer, "Inner")]] as const) {
        const more = await bea("goals.create", { ...warm, projectId, title });
        if (more.data.goal.status === "draft") await bea("goals.confirm", { goalId: more.data.goal.id });
        const its = (await bea("goals.get", { goalId: more.data.goal.id })).data.goal.folderId as string;
        const r = await bea("files.folder.move", { folderId: its, toParentId: above });
        assert.equal(r.status, 200, r.body);
        moved.push(its);
        holders.push(above);
      }
      const binned = (await bea("files.create", { folderId: goalsId, name: "binned.txt", content: { text: "x" }, mime: "text/plain" })).data.file.fileId as string;
      assert.equal((await bea("files.delete", { fileId: binned })).status, 200);
      // a folder of their own in Goals with no goal below it, and a folder they delete there
      const empty = await under(goalsId, "Empty");
      const kept = (await bea("files.create", { folderId: empty, name: "kept.txt", content: { text: "x" }, mime: "text/plain" })).data.file.fileId as string;
      const binnedFolder = await under(sub, "Binned");
      assert.equal((await bea("files.folder.delete", { folderId: binnedFolder })).status, 200);
      // and the same out in their own folders, beside the goal folder they moved there
      const awayFolder = await under(holders[1]!, "Binned");
      assert.equal((await bea("files.folder.delete", { folderId: awayFolder })).status, 200);
      const awayFile = (await bea("files.create", { folderId: holders[1]!, name: "away.txt", content: { text: "x" }, mime: "text/plain" })).data.file.fileId as string;
      assert.equal((await bea("files.delete", { fileId: awayFile })).status, 200);
      // an automation of theirs from before
      const auto = await automation(bea, [{ id: "a1", key: "files.create", input: { folderId: goalsId, name: "by-automation.txt", content: { text: "x" }, mime: "text/plain" } }]);
      // cal was given the folder above, so cal sees what is put in it
      const names = async (): Promise<string> => (await cal("files.list", { folder: goalsId })).body;
      const run = async (): Promise<string> => {
        const started = await bea("automations.run", { automationId: auto });
        const runId = /run_[a-z0-9]+/.exec(started.body)?.[0];
        assert.ok(runId, started.body);
        let last = "";
        for (let i = 0; i < 60 && !/"(succeeded|failed|stopped|waiting)"/.test(last); i++) {
          await d.hooks?.pump?.();
          last = (await bea("runs.get", { runId })).body + (await bea("runs.steps", { runId })).body;
        }
        return last;
      };
      // it does its work while they may
      assert.match(await run(), /"succeeded"/);
      assert.match(await names(), /by-automation/);
      const first = (JSON.parse(await names()) as { data: { files: Array<{ fileId: string; name: string }> } }).data.files.find((f) => f.name.includes("by-automation"))!;
      assert.equal((await bea("files.delete", { fileId: first.fileId })).status, 200);
      assert.doesNotMatch(await names(), /by-automation/);

      // cal asks for the folder; whoever owns it is offered to say yes
      const asked = await cal("access.request", { resource: { type: "folder", id: folderId }, level: "edit" });
      const requestId = /"id":"([a-z]+_[A-Za-z0-9]+)"/.exec(asked.body)?.[1];
      assert.ok(requestId, asked.body);

      if (closed) assert.equal((await call(d, "access.audience_set", { resource: { type: "record", id: made.data.recordId ?? made.data.project?.recordId }, audience: "added", idempotencyKey: "pgh-closed" })).status, 200);
      await call(d, "projects.members.remove", { projectId, principal: beaId });
      await d.hooks?.pump?.();

      const mine = (await bea("files.folder.create", { parentId: own, name: "Mine" })).data.folder.folderId;
      const acts: Array<[string, Record<string, unknown>]> = [
        ...folderActs(folderId),
        ...folderActs(goalsId),
        ...give({ type: "thread", id: threadId }),
        ["files.create", { folderId: goalsId, name: "after.txt", content: { text: "x" }, mime: "text/plain" }],
        ["files.folder.create", { parentId: goalsId, name: "after" }],
        ["files.folder.move", { folderId: mine, toParentId: goalsId }],
        ...folderActs(sub),
        ...folderActs(outer),
        ["files.create", { folderId: sub, name: "after.txt", content: { text: "x" }, mime: "text/plain" }],
        ["files.restore", { fileId: binned }],
        ["files.folder.restore", { folderId: binnedFolder }],
        ["files.folder.restore", { folderId: awayFolder }],
        ["files.restore", { fileId: awayFile }],
        ...folderActs(empty),
        ["files.create", { folderId: empty, name: "after.txt", content: { text: "x" }, mime: "text/plain" }],
        ["files.folder.create", { parentId: empty, name: "after" }],
        ["files.copy", { fileId: kept, toFolderId: mine }],
        ["files.rename", { fileId: kept, name: "renamed.txt" }],
      ];
      // taking somebody else's access away, named by the grant
      for (const id of [folderId, goalsId]) {
        const listed = await call(d, "access.grants.list", { resource: { type: "folder", id } });
        const grants = (JSON.parse(JSON.stringify(listed.data)) as { grants: Array<{ id: string; subject: { id: string } }> }).grants.filter((g) => g.subject.id !== beaId);
        assert.ok(grants.length > 0, "somebody else has access here");
        acts.push(["access.unshare", { grantId: grants[0]!.id }]);
      }
      acts.push(["access.requests.approve", { requestId }], ["access.unshare", { source: `goal:${goalId}` }]);
      const open: string[] = [];
      for (const [cap, input] of acts) {
        const r = await bea(cap, input);
        if (r.status === 200) open.push(`${cap} ${JSON.stringify(input)}`);
      }
      assert.deepEqual(open, [], `still allowed:\n${open.join("\n")}`);

      // (the one moved into their private folders was already out of the owner's reach by the move itself, made while they led)
      for (const its of moved.slice(0, 1)) assert.equal((await call(d, "access.share", { resource: { type: "folder", id: its }, subject: { kind: "person", id: calId }, level: "view", idempotencyKey: `pgh-deep-${its}` })).status, 200, "the owner is not locked out of a folder moved deeper");

      // the Goals folder under another name is the same folder, also with nothing but an empty folder left to go by
      // (the owner puts the one goal folder still directly in it a level down, so no goal folder sits in it either)
      assert.equal((await call(d, "files.folder.move", { folderId, toParentId: sub })).status, 200);
      assert.equal((await call(d, "files.folder.rename", { folderId: goalsId, name: "Targets" })).status, 200);
      for (const [cap, input] of [["files.create", { folderId: empty, name: "renamed.txt", content: { text: "x" }, mime: "text/plain" }], ["files.folder.restore", { folderId: binnedFolder }]] as const)
        assert.notEqual((await bea(cap, input)).status, 200, `${cap} after the rename`);
      assert.equal((await call(d, "files.folder.rename", { folderId: goalsId, name: "Goals" })).status, 200);
      assert.equal((await call(d, "files.folder.move", { folderId, toParentId: goalsId })).status, 200);

      const end = await run();
      console.log("PGH automation", closed, end.slice(0, 1500));
      assert.doesNotMatch(await names(), /by-automation/, `an old automation is stopped at the same door: ${end}`);

      // the company\x27s owner is not held, and nothing here was taken from them
      for (const id of [folderId, goalsId]) assert.equal((await call(d, "access.share", { resource: { type: "folder", id }, subject: { kind: "person", id: calId }, level: "view", idempotencyKey: `pgh-owner-${id}` })).status, 200);

      // a company from before this update never wrote down which folder it made: the goal folders in it still say so
      const db = new DatabaseSync(path.join(dir, "modules.db"));
      assert.ok(db.prepare("DELETE FROM goals_root").run().changes, "there was a note to forget");
      db.close();
      assert.equal((await call(d, "files.folder.rename", { folderId: goalsId, name: "Targets" })).status, 200);
      for (const [cap, input] of [["files.create", { folderId: goalsId, name: "older.txt", content: { text: "x" }, mime: "text/plain" }], ["files.folder.restore", { folderId: binnedFolder }], ["access.share", { resource: { type: "folder", id: goalsId }, subject: { kind: "person", id: calId }, level: "view" }]] as const)
        assert.notEqual((await bea(cap, input)).status, 200, `${cap} in an older company after the rename`);
    } finally {
      await d.stop();
    }
  });

async function automation(as: As, nodes: unknown[]): Promise<string> {
  const made = await as("automations.create", { name: "Old one", definition: { triggers: [{ key: "manual" }], nodes } });
  assert.equal(made.status, 200, made.body);
  const id = /aut_[a-z0-9]+/.exec(made.body)![0];
  const on = await as("automations.set_enabled", { automationId: id, enabled: true });
  assert.equal(on.status, 200, on.body);
  return id;
}
