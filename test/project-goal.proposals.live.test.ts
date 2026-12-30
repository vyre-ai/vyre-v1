// Whoever may not change a project can not act on what waits in its goals folders either: a proposed change, a comment or a mark names only its own id.
import assert from "node:assert/strict";
import test from "node:test";
import { CORE_SPACE } from "../fixtures/seed/core/index.ts";
import { boot, call, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import { join } from "./project-goal-kit.ts";

/** the fields of a reply this test reads */
type Reply = { projectId?: string; recordId?: string; project?: { projectId?: string; recordId?: string }; goal: { id: string; status: string; folderId: string }; folder: { parentId: string } };

for (const closed of [false, true])
  test(`proposals, comments and marks after being taken off ${closed ? "a closed" : "an open"} project`, async () => {
    const who = new Map<string, unknown>();
    const d = await boot(seededDir(), undefined, undefined, { session: ((h: Record<string, string>) => who.get(String(h["authorization"] ?? "").replace(/^Bearer /, "")) ?? null) } as never);
    const person = (id: string) => ({ space: CORE_SPACE, principal: { kind: "person", id }, device: "t" });
    const as = (token: string) => async (cap: string, input: unknown = {}): Promise<{ status: number; body: string; data: Reply }> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "idempotency-key": `pgp-${Math.random()}` }, body: JSON.stringify(input) });
      const body = await r.text();
      return { status: r.status, body, data: (JSON.parse(body) as { data?: unknown }).data as Reply };
    };
    try {
      who.set(d.token, person("usr_olivia"));
      await connect(d);
      await join(d, "bea");
      const people = (await call(d, "access.principals.list", { kind: "person" })).data as { principals: Array<{ id: string }> };
      const beaId = people.principals.find((p) => JSON.stringify(p).includes("bea Test"))!.id;
      who.set("bea", person(beaId));
      const agent = await newAgent(d, "Juno");
      who.set("juno", { space: CORE_SPACE, principal: { kind: "agent", id: agent.id }, actingFor: beaId, device: "t" });
      const [bea, juno, owner] = [as("bea"), as("juno"), as(d.token)];
      const made = await owner("projects.create", { type: "project", title: "Website" });
      const projectId = (made.data.projectId ?? made.data.project?.projectId) as string;
      const recordId = (made.data.recordId ?? made.data.project?.recordId) as string;
      await owner("projects.members.set", { projectId, principal: beaId, role: "lead" });
      const added = await bea("goals.create", { projectId, title: "Launch", finish: { kind: "owner", line: "x" }, deadline: Date.now() + 86_400_000, leadAgentId: agent.id });
      assert.equal(added.status, 200, added.body);
      const goalId = added.data.goal.id as string;
      if (added.data.goal.status === "draft") assert.equal((await bea("goals.confirm", { goalId })).status, 200);
      const goalFolder = (await bea("goals.get", { goalId })).data.goal.folderId as string;
      const goalsId = (await owner("files.folder.get", { folderId: goalFolder })).data.folder.parentId as string;
      const under = /fld_[a-z0-9]+/.exec((await bea("files.folder.create", { parentId: goalsId, name: "Under Goals" })).body.replaceAll(goalsId, ""))![0];

      const waiting: Array<{ fileId: string; changesetId: string }> = [];
      const notes: Array<[string, Record<string, unknown>]> = [];
      for (const folderId of [goalFolder, under]) {
        const file = await bea("files.create", { folderId, name: "plan.txt", content: { text: "one\ntwo\n" }, mime: "text/plain" });
        const fileId = /fil_[a-z0-9]+/.exec(file.body)![0];
        const comment = await bea("files.comments.add", { fileId, anchor: { kind: "file" }, text: "mine" });
        assert.equal(comment.status, 200, comment.body);
        const commentId = /fcm_[a-z0-9]+/.exec(comment.body)![0];
        notes.push(["files.comments.resolve", { commentId, resolved: true }], ["files.comments.delete", { commentId }]);
        const mark = await bea("files.marks.add", { target: { type: "file", id: fileId }, kind: "highlight", shape: "span", text: "two" });
        assert.equal(mark.status, 200, mark.body);
        assert.ok(/mrk_/.test(mark.body), mark.body);
        notes.push(["files.marks.remove", { markId: /mrk_[a-z0-9]+/.exec(mark.body)![0] }]);
        assert.equal((await bea("files.folder.settings", { folderId, reviewChanges: true })).status, 200);
        const write = await juno("files.write", { fileId, content: { text: "one\nDRAFT\n" } });
        const changesetId = /chg_[a-z0-9]+/.exec(write.body)?.[0];
        assert.ok(changesetId, write.body);
        waiting.push({ fileId, changesetId });
      }
      const projectFolder = (await owner("files.folder.get", { folderId: goalsId })).data.folder.parentId;
      const fileIn = async (folderId: string, name: string): Promise<string> => /fil_[a-z0-9]+/.exec((await bea("files.create", { folderId, name, content: { text: "one\ntwo\n" }, mime: "text/plain" })).body)![0];
      const propose = async (fileId: string): Promise<string> => {
        const write = await juno("files.write", { fileId, content: { text: "one\nDRAFT\n" } });
        const changesetId = /chg_[a-z0-9]+/.exec(write.body)?.[0];
        assert.ok(changesetId, write.body);
        return changesetId;
      };
      // proposed in a folder outside Goals, the file moved into the goal afterwards
      const mine = /fld_[a-z0-9]+/.exec((await bea("files.folder.create", { parentId: projectFolder, name: "Mine" })).body.replaceAll(projectFolder, ""))![0];
      assert.equal((await bea("files.folder.settings", { folderId: mine, reviewChanges: true })).status, 200);
      const movedFile = await fileIn(mine, "moved.txt");
      waiting.push({ fileId: movedFile, changesetId: await propose(movedFile) });
      const moved = await bea("files.move", { fileId: movedFile, toFolderId: goalFolder });
      assert.equal(moved.status, 200, moved.body);
      // "changes wait for a yes" on the whole project folder: the proposal is filed there
      const deepFile = await fileIn(goalFolder, "deep.txt");
      for (const folderId of [goalsId, projectFolder]) assert.equal((await owner("files.folder.settings", { folderId, reviewChanges: true })).status, 200);
      waiting.push({ fileId: deepFile, changesetId: await propose(deepFile) });
      assert.equal(new Set(waiting.map((w) => w.changesetId)).size, waiting.length, "each is its own proposal");
      if (closed) assert.equal((await owner("access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" })).status, 200);
      assert.equal((await owner("projects.members.remove", { projectId, principal: beaId })).status, 200);

      const open: string[] = [];
      const refused = async (cap: string, input: unknown): Promise<void> => {
        for (const [name, f] of [["bea", bea], ["agent", juno]] as const) if ((await f(cap, input)).status === 200) open.push(`${name} ${cap} ${JSON.stringify(input)}`);
      };
      for (const { changesetId } of waiting) {
        await refused("changesets.edit", { changesetId, path: "plan.txt", startLine: 1, removeLines: 1, lines: ["EVIL"] });
        await refused("changesets.comments.add", { changesetId, anchor: { kind: "file" }, text: "x" });
        await refused("changesets.request_changes", { changesetId, note: "no" });
        await refused("changesets.revert_change", { changesetId, path: "plan.txt" });
        await refused("changesets.approve", { changesetId });
        await refused("changesets.discard", { changesetId });
      }
      for (const [cap, input] of notes) await refused(cap, input);
      // a closed project: what lies in the goal folder can not even be opened
      if (closed) {
        for (const { changesetId } of waiting) for (const cap of ["changesets.get", "changesets.diff", "changesets.comments.list"]) await refused(cap, { changesetId });
        for (const [name, f] of [["bea", bea], ["agent", juno]] as const) {
          const list = (await f("changesets.list")).body;
          for (const { changesetId } of waiting) if (list.includes(changesetId)) open.push(`${name} lists ${changesetId}`);
        }
      }
      assert.deepEqual(open, [], `still allowed:\n${open.join("\n")}`);

      for (const { fileId, changesetId } of waiting) {
        assert.doesNotMatch((await owner("files.read", { fileId })).body, /EVIL|DRAFT/, "nothing changed in the file");
        assert.equal((await owner("changesets.approve", { changesetId })).status, 200, "the owner is not held");
      }
    } finally {
      await d.stop();
    }
  });
