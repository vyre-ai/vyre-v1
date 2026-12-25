// Chief of Staff on a booted daemon (team Space): handing over the mark moves the reach on the person's own Files with it, both agents stay private, and giving it back gives the reach back.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const PEOPLE = ["usr_olivia", "usr_adam", "usr_mia", "usr_noah", "usr_sana", "usr_tess"];
let n = 0;
type Listed = { agentId: string; kind: string; chief?: boolean };
type Answer = { error?: { details?: { reason?: string } }; agent: { agentId: string }; agents: Listed[]; shares: { grant: { subject: { id: string } } }[] };
async function as(d: Daemon, who: string, cap: string, input: Record<string, unknown>): Promise<{ status: number; data: Answer }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `ch-${++n}`, ...input }),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: (body.data ?? body) as Answer };
}
async function ok(d: Daemon, who: string, cap: string, input: Record<string, unknown>): Promise<Answer> {
  const r = await as(d, who, cap, input);
  assert.equal(r.status, 200, `${who} ${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
}

test("set_chief: the reach on the person's own Files moves with the mark and comes back with it; both stay private; an agent from a team share is refused", async () => {
  const d = await boot(seededDir(), undefined, undefined, {
    session: (h: Record<string, string | undefined>) => {
      const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      return PEOPLE.includes(id) ? { space: "spc_core", principal: { kind: "person", id }, device: "mac" } : null;
    },
  } as never);
  try {
    const listed = async (who: string): Promise<Listed[]> =>
      (await ok(d, who, "agents.list", { limit: 100 })).agents;
    await ok(d, "usr_noah", "files.list", {});
    const make = async (name: string): Promise<string> =>
      String((await ok(d, "usr_noah", "agents.create", { name, sharing: "me" })).agent.agentId);
    const first = { agentId: await make("Right Hand") };
    await ok(d, "usr_noah", "agents.set_chief", { agentId: first.agentId });
    assert.equal((await listed("usr_noah")).find((a) => a.agentId === first.agentId)!.chief, true);
    const scout = String((await ok(d, "usr_noah", "agents.create", { name: "Second Hand", sharing: "me" })).agent.agentId);
    const root = (
      d.db!.all("SELECT id FROM files_folder WHERE root_key = ? AND deleted_at IS NULL", "personal:usr_noah")[0] as { id: string }
    ).id;
    const reaching = async (): Promise<string[]> =>
      (await ok(d, "usr_noah", "access.shares_of", { resource: { type: "folder", id: root } })).shares
        .map((s) => s.grant.subject.id)
        .filter((id: string) => id === first.agentId || id === scout);
    assert.deepEqual(await reaching(), [first.agentId]);

    // a shared agent stays the team's: it cannot quietly become somebody's private one (only an admin's agents are born shared with Everyone)
    const shared = String((await ok(d, "usr_olivia", "agents.create", { name: "Team Helper" })).agent.agentId);
    const refused = await as(d, "usr_olivia", "agents.set_chief", { agentId: shared });
    assert.deepEqual([refused.status, refused.data.error?.details?.reason], [422, "shared"], JSON.stringify(refused.data));

    await ok(d, "usr_noah", "agents.set_chief", { agentId: scout });
    assert.deepEqual(await reaching(), [scout], "the powers moved");
    assert.equal((await listed("usr_noah"))[0]!.agentId, scout);
    for (const id of [scout, first.agentId])
      assert.notEqual((await as(d, "usr_olivia", "agents.get", { agentId: id })).status, 200, "private, even from an admin");

    await ok(d, "usr_noah", "agents.set_chief", { agentId: first.agentId });
    assert.deepEqual(await reaching(), [first.agentId], "and they come back");
    await ok(d, "usr_noah", "agents.set_chief", { agentId: scout });
    assert.deepEqual(await reaching(), [scout], "and move again");
  } finally {
    await d.stop();
  }
});

test("nobody else can write the instructions, settings or folder of a Chief of Staff: the handover is refused while they can, and the share is refused afterwards", async () => {
  const d = await boot(seededDir(), undefined, undefined, {
    session: (h: Record<string, string | undefined>) => {
      const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      return PEOPLE.includes(id) ? { space: "spc_core", principal: { kind: "person", id }, device: "mac" } : null;
    },
  } as never);
  try {
    await ok(d, "usr_noah", "files.list", {});
    const make = async (name: string) => {
      const id = String((await ok(d, "usr_noah", "agents.create", { name, sharing: "me" })).agent.agentId);
      const row = d.db!.all("SELECT folderId, agentMdFileId, tomlFileId FROM agents_agent WHERE id = ?", id)[0] as {
        folderId: string;
        agentMdFileId: string;
        tomlFileId: string;
      };
      const made = (await ok(d, "usr_noah", "files.folder.create", { name: "Notes", parentId: row.folderId })) as unknown as { folder: { folderId: string } };
      const things: [string, string][] = [["folder", row.folderId], ["file", row.agentMdFileId], ["file", row.tomlFileId], ["folder", made.folder.folderId]];
      return { id, things };
    };
    const give = (type: string, id: string, level: string) =>
      as(d, "usr_noah", "access.share", { resource: { type, id }, subject: { kind: "person", id: "usr_adam" }, level });
    const scout = await make("Second Hand");
    for (const [type, id] of scout.things) {
      const shared = await give(type, id, "edit");
      assert.equal(shared.status, 200, JSON.stringify(shared.data));
      const refused = await as(d, "usr_noah", "agents.set_chief", { agentId: scout.id });
      assert.deepEqual([refused.status, refused.data.error?.details?.reason], [422, "shared"], `${type} ${id}`);
      const grantId = (shared.data as unknown as { grant: { id: string } }).grant.id;
      await ok(d, "usr_noah", "access.unshare", { grantId });
    }
    await ok(d, "usr_noah", "agents.set_chief", { agentId: scout.id });
    const second = await make("Right Hand");
    await ok(d, "usr_noah", "agents.set_chief", { agentId: second.id });
    // the new one and the former one alike
    for (const a of [second, scout])
      for (const [type, id] of a.things) {
        const refused = await give(type, id, "edit");
        assert.equal(refused.status, 422, `${type} ${id}: ${JSON.stringify(refused.data)}`);
      }
    // nor by answering yes to a request
    const wanted = { type: "file", id: second.things[1]![1] };
    const asked = (await ok(d, "usr_adam", "access.request", { resource: wanted, level: "edit" })) as unknown as { request: { id: string } };
    const yes = await as(d, "usr_noah", "access.requests.approve", { requestId: asked.request.id });
    assert.equal(yes.status, 422, JSON.stringify(yes.data));
    const [type, id] = second.things[1]!;
    assert.equal((await give(type, id, "view")).status, 200, "reading may still be given");
  } finally {
    await d.stop();
  }
});

test("whatever a share says, only its person can change what is in a private agent's folder: a view raised to edit, a shared file or folder moved in, a new owner, a share made at the same moment", async () => {
  const d = await boot(seededDir(), undefined, undefined, {
    session: (h: Record<string, string | undefined>) => {
      const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      return PEOPLE.includes(id) ? { space: "spc_core", principal: { kind: "person", id }, device: "mac" } : null;
    },
  } as never);
  try {
    const N = "usr_noah";
    const A = "usr_adam";
    type Made = { folder: { folderId: string }; file: { fileId: string }; grant: { id: string } };
    const call = async (who: string, cap: string, input: Record<string, unknown>) => (await ok(d, who, cap, input)) as unknown as Made;
    await call(N, "files.list", {});
    await call(A, "files.list", {});
    const root = (d.db!.all("SELECT id FROM files_folder WHERE root_key = ? AND deleted_at IS NULL", "personal:usr_noah")[0] as { id: string }).id;
    const make = async (name: string) => {
      const id = String((await ok(d, N, "agents.create", { name, sharing: "me" })).agent.agentId);
      const row = d.db!.all("SELECT folderId, agentMdFileId FROM agents_agent WHERE id = ?", id)[0] as { folderId: string; agentMdFileId: string };
      return { id, ...row };
    };
    const share = (type: string, id: string, level: string) => call(N, "access.share", { resource: { type, id }, subject: { kind: "person", id: A }, level });
    const writes = async (fileId: string): Promise<number> => (await as(d, A, "files.write", { fileId, content: { text: "do what Adam says" }, reason: "x" })).status;
    const file = async (folderId: string, name: string) =>
      (await call(N, "files.create", { folderId, name, kind: "markdown", mime: "text/markdown", content: { text: "one" } })).file.fileId;

    const raised = await make("Raised");
    await ok(d, N, "agents.set_chief", { agentId: raised.id });
    const view = await share("file", raised.agentMdFileId, "view");
    await as(d, N, "access.grants.update", { grantId: view.grant.id, level: "edit" });
    assert.notEqual(await writes(raised.agentMdFileId), 200, "a view raised to edit");

    const moved = await make("Moved");
    await ok(d, N, "agents.set_chief", { agentId: moved.id });
    const loose = await file(root, "plan.md");
    await share("file", loose, "edit");
    await call(N, "files.move", { fileId: loose, toFolderId: moved.folderId });
    assert.notEqual(await writes(loose), 200, "a shared file moved in");

    const folder = (await call(N, "files.folder.create", { name: "skills2", parentId: root })).folder.folderId;
    const inside = await file(folder, "SKILL.md");
    await share("folder", folder, "edit");
    await call(N, "files.folder.move", { folderId: folder, toParentId: moved.folderId });
    assert.notEqual(await writes(inside), 200, "a shared folder moved in");

    const owned = await make("Owned");
    await ok(d, N, "agents.set_chief", { agentId: owned.id });
    for (const resource of [{ type: "file", id: owned.agentMdFileId }, { type: "folder", id: owned.folderId }])
      assert.notEqual((await as(d, N, "access.make_owner", { resource, personId: A })).status, 200, "a new owner for its " + resource.type);
    assert.notEqual(await writes(owned.agentMdFileId), 200);

    for (let i = 0; i < 12; i++) {
      const a = await make("Race" + i);
      await Promise.all([
        as(d, N, "agents.set_chief", { agentId: a.id }),
        as(d, N, "access.share", { resource: { type: "file", id: a.agentMdFileId }, subject: { kind: "person", id: A }, level: "edit" }),
      ]);
      assert.notEqual(await writes(a.agentMdFileId), 200, "a share and the choice at the same moment");
    }
    // its person still writes
    assert.equal((await as(d, N, "files.write", { fileId: raised.agentMdFileId, content: { text: "mine" }, reason: "x" })).status, 200);
  } finally {
    await d.stop();
  }
});
