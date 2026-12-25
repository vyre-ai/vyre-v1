// Who may open an agent's own folder, on a real server. A private one (an Assistant, an "only me" agent) is its person's and the agent's alone: not a colleague's, not an admin's, not the owner's of
// the Space, through any way in. A team agent's folder stays open to the team, and an "only me" agent that is shared later opens again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownAgent } from "../../fixtures/own-agent.ts";
import { bootOn, KEYS, PASSWORD, SPACE, type Data, type Reply } from "./agent-folder-rig.ts";

test("a private agent's folder is open to its person and that agent only, and a team agent's folder stays as it is", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-folders-"));
  let d = await bootOn(dir);
  let n = 0;
  const post = async (cap: string, input: Record<string, unknown>, token?: string): Promise<Reply> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown; error?: Reply["error"] };
    return { status: r.status, data: b.data as Data, ...(b.error ? { error: b.error } : {}) };
  };
  const ok = async (cap: string, input: Record<string, unknown>, token?: string): Promise<Data> => {
    const r = await post(cap, input, token);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.error)}`);
    return r.data!;
  };
  const key = () => `af-${++n}`;
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await ok("identity.claim_owner", {
      code,
      spaceId: SPACE,
      username: "olivia",
      displayName: "Olivia",
      password: PASSWORD,
      ...device,
      keys: KEYS,
    });
    const olivia = (await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })).session
      .token as string;
    const join = async (username: string, role: string): Promise<{ token: string; id: string }> => {
      const invite = await ok("members.invites.create", { role, idempotencyKey: key() }, olivia);
      const inviteCode = decodeURIComponent(new URL(invite.link as string).pathname.split("/").pop() ?? "");
      const j = await ok("members.accept", {
        code: inviteCode,
        username,
        password: PASSWORD,
        deviceName: "Browser",
        deviceClass: "desktop",
        keys: KEYS,
      });
      return { token: j.token as string, id: j.personId as string };
    };
    const ruby = await join("ruby", "rol_member");
    const sam = await join("sam", "rol_member");
    const adam = await join("adam", "rol_admin");
    const others = [
      ["a colleague", sam.token],
      ["an admin", adam.token],
      ["the owner of the Space", olivia],
    ] as const;

    const team = (await ok("agents.create", { name: "Scout", idempotencyKey: key() }, olivia)).agent;
    const diary = (await ok("agents.create", { name: "Diary", sharing: "me", idempotencyKey: key() }, ruby.token)).agent;
    await d.hooks!.pump();
    type A = { id: string; folderId: string };
    const assistantOf = (person: string): A =>
      d.db!.all(`SELECT id, folderId FROM agents_agent WHERE ownerId = ? AND kind = 'assistant'`, person)[0] as A;
    await ownAgent((cap, input) => ok(cap, input, ruby.token));
    await d.hooks!.pump();
    const privateOnes: [string, A][] = [
      ["Assistant", assistantOf(ruby.id)],
      ["only me agent", { id: diary.agentId, folderId: diary.folderId }],
    ];

    /** Ruby's own secret in the folder, a subfolder, and the instructions page. */
    const fill = async (folderId: string) => {
      const file = (
        await ok(
          "files.create",
          { folderId, name: "secret.txt", content: { text: "RUBY SECRET zebra" }, idempotencyKey: key() },
          ruby.token,
        )
      ).file.fileId as string;
      const sub = (await ok("files.folder.create", { parentId: folderId, name: "kept", idempotencyKey: key() }, ruby.token))
        .folder.folderId as string;
      const listed = (await ok("files.list", { folder: folderId }, ruby.token)).files as { name: string; fileId: string }[];
      const instructions = listed.find((f) => f.name === "AGENT.md")!.fileId;
      return { folderId, file, sub, instructions };
    };

    const shutTo = async (label: string, f: Awaited<ReturnType<typeof fill>>, who: string, token: string) => {
      const ways: [string, Record<string, unknown>][] = [
        ["files.list", { folder: f.folderId }],
        ["files.folder.get", { folderId: f.folderId }],
        ["files.read", { fileId: f.file, as: "text" }],
        ["files.read", { fileId: f.instructions, as: "text" }],
        ["files.get", { fileId: f.file }],
        ["files.versions", { fileId: f.instructions }],
        ["files.create", { folderId: f.folderId, name: "planted.txt", content: { text: "x" } }],
        ["files.create", { folderId: f.sub, name: "planted.txt", content: { text: "x" } }],
        ["files.folder.create", { parentId: f.folderId, name: "planted" }],
        ["files.write", { fileId: f.instructions, content: { text: "changed by someone else" } }],
        ["files.rename", { fileId: f.file, name: "renamed.txt" }],
        ["files.move", { fileId: f.file, toFolderId: team.folderId }],
        ["files.copy", { fileId: f.file, toFolderId: team.folderId }],
        ["files.delete", { fileId: f.file }],
        ["files.folder.rename", { folderId: f.sub, name: "renamed" }],
        ["files.folder.delete", { folderId: f.folderId }],
        ["access.share", { resource: { type: "folder", id: f.folderId }, subject: { kind: "person", id: sam.id }, level: "edit" }],
      ];
      for (const [cap, input] of ways) {
        const reads = cap === "files.list";
        const r = await post(cap, reads ? input : { ...input, idempotencyKey: key() }, token);
        // a list may answer, with nothing in it
        if (reads && r.status === 200) {
          assert.deepEqual([r.data?.files, r.data?.folders], [[], []], `${label}: ${who} must see nothing in the folder`);
          continue;
        }
        assert.ok(
          r.status !== 200 && /^(permission\.|validation\.not_found)/.test(r.error?.code ?? ""),
          `${label}: ${who} must be refused ${cap}, got ${r.status} ${r.error?.code ?? ""} ${r.error?.message ?? ""}`,
        );
      }
      // the lists that do not name the folder: search, recent files, the tree of the Files screen
      for (const [cap, input] of [
        ["files.folder.search", { q: "secret" }],
        ["files.folder.search", { q: "zebra" }],
        ["files.recent", {}],
        ["files.tree", {}],
        ["files.trash.list", {}],
        ["search.query", { q: "zebra" }],
      ] as [string, Record<string, unknown>][]) {
        const r = await post(cap, input, token);
        const text = JSON.stringify(r.data ?? null);
        for (const id of [f.folderId, f.file, f.instructions, f.sub])
          assert.ok(!text.includes(id), `${label}: ${cap} must not show ${who} anything in the folder`);
      }
    };

    const filled: [string, Awaited<ReturnType<typeof fill>>][] = [];
    for (const [label, a] of privateOnes) filled.push([label, await fill(a.folderId)]);
    for (const [label, f] of filled) for (const [who, token] of others) await shutTo(label, f, who, token);
    for (const [label, f] of filled) {
      const read = await ok("files.read", { fileId: f.file, as: "text" }, ruby.token);
      assert.match(read.text, /RUBY SECRET/, `${label}: its person still reads it`);
      await ok("files.write", { fileId: f.instructions, content: { text: "mine" }, idempotencyKey: key() }, ruby.token);
    }

    // a team agent's folder stays as it is
    await ok("files.list", { folder: team.folderId }, sam.token);
    await ok(
      "files.create",
      { folderId: team.folderId, name: "from-sam.txt", content: { text: "x" }, idempotencyKey: key() },
      sam.token,
    );

    // an agent a private chat made, and a helper of a project that is one person's: open to who may open the chat or project
    const chat = (
      await ok("chat.start", { kind: "chat", agentIds: [assistantOf(ruby.id).id], title: "Ruby alone", idempotencyKey: key() }, ruby.token)
    ).thread.threadId as string;
    const made = await ok("threads.agent.create", { threadId: chat, name: "Chat helper", idempotencyKey: key() }, ruby.token);
    const inChat = d.db!.all(`SELECT folderId FROM agents_agent WHERE threadId = ?`, chat)[0] as { folderId: string };
    assert.ok(inChat, JSON.stringify(made));
    await d.hooks!.pump();
    const project = await ok("projects.create", { type: "project", title: "Ruby only", idempotencyKey: key() }, ruby.token);
    const inProject = (
      await ok("agents.create", { name: "Project helper", projectId: project.projectId, idempotencyKey: key() }, ruby.token)
    ).agent;
    await d.hooks!.pump();
    const chatFiles = await fill(inChat.folderId);
    for (const [who, token] of others) await shutTo("chat agent", chatFiles, who, token);
    // the helper's folder goes with its project: open while the project is, closed when the project is
    const helper = await fill(inProject.folderId);
    await ok("files.read", { fileId: helper.file, as: "text" }, sam.token);
    await ok("access.audience_set", { resource: { type: "record", id: project.recordId }, audience: "added" }, ruby.token);
    assert.notEqual((await post("projects.get", { projectId: project.projectId }, sam.token)).status, 200);
    await shutTo("helper of a closed project", helper, "a colleague", sam.token);

    // after a restart it is all still so, and there is nothing left to write
    await d.stop();
    d = await bootOn(dir);
    for (const [label, f] of filled) for (const [who, token] of others) await shutTo(label, f, who, token);

    // it answers like a folder that is not there
    const shutOut = async (folder: string) =>
      assert.equal((await post("files.list", { folder }, sam.token)).error?.code, "validation.not_found");

    // given to one named person, its folder opens to that person and nobody else, and closes again with the sharing
    const [, diaryFiles] = filled[1]!;
    const share = { resource: { type: "agent", id: diary.agentId }, subject: { kind: "person", id: sam.id } };
    await ok("access.share", { ...share, level: "use", idempotencyKey: key() }, ruby.token);
    await ok("files.read", { fileId: diaryFiles.file, as: "text" }, sam.token);
    for (const [who, token] of others.slice(1)) await shutTo("given to Sam", diaryFiles, who, token);
    await ok("access.unshare", { ...share, idempotencyKey: key() }, ruby.token);
    await shutTo("taken back from Sam", diaryFiles, "a colleague", sam.token);

    // only its person changes who a private agent is shared with, and Only people added adds nobody
    const [, assistantFiles] = filled[0]!;
    const agentRef = { type: "agent", id: diary.agentId };
    const olive = (d.db!.all(`SELECT ownerId FROM agents_agent WHERE ownerId NOT IN (?, ?, ?) LIMIT 1`, ruby.id, sam.id, adam.id)[0] as { ownerId: string }).ownerId;
    for (const token of [olivia, adam.token]) {
      const me = { resource: agentRef, subject: { kind: "person", id: olive }, level: "use", idempotencyKey: key() };
      assert.notEqual((await post("access.share", me, token)).status, 200);
      assert.notEqual((await post("access.audience_set", { resource: agentRef, audience: "added" }, token)).status, 200);
    }
    for (const resource of [agentRef, { type: "folder", id: diary.folderId }, { type: "folder", id: assistantFiles.folderId }])
      await post("access.audience_set", { resource, audience: "added" }, ruby.token);
    for (const [label, f] of filled) for (const [who, token] of others) await shutTo(`${label} after Only people added`, f, who, token);

    // an Assistant given to somebody never opens its folder
    const given = { resource: { type: "agent", id: assistantOf(ruby.id).id }, subject: { kind: "person", id: sam.id } };
    await post("access.share", { ...given, level: "use", idempotencyKey: key() }, ruby.token);
    await shutTo("Assistant given to Sam", assistantFiles, "a colleague", sam.token);

    // shared for a while, the folder closes when the while ends
    const soon = { window: undefined, expiresAt: Date.now() + 4000 };
    await ok("access.share", { ...share, level: "use", conditions: { expiresAt: soon.expiresAt }, idempotencyKey: key() }, ruby.token);
    await ok("files.read", { fileId: diaryFiles.file, as: "text" }, sam.token);
    while (Date.now() <= soon.expiresAt) await new Promise((r) => setImmediate(r));
    await shutTo("shared until a moment ago", diaryFiles, "a colleague", sam.token);
    await ok("access.unshare", { ...share, idempotencyKey: key() }, ruby.token);

    // somebody who may manage the agent may not pass its folder or a file in it on
    await ok("access.share", { ...share, level: "manage", idempotencyKey: key() }, ruby.token);
    for (const resource of [agentRef, { type: "folder", id: diary.folderId }, { type: "file", id: diaryFiles.file }]) {
      const on = { resource, subject: { kind: "person", id: adam.id }, level: "view", idempotencyKey: key() };
      assert.notEqual((await post("access.share", on, sam.token)).status, 200, `passing on the ${resource.type}`);
    }
    const sams = (await ok("files.create", { folderId: diary.folderId, name: "sams.txt", content: { text: "x" }, idempotencyKey: key() }, sam.token)).file.fileId;
    const onSams = { resource: { type: "file", id: sams }, subject: { kind: "person", id: adam.id }, level: "view", idempotencyKey: key() };
    assert.notEqual((await post("access.share", onSams, sam.token)).status, 200, "passing on a file Sam made there");
    await ok("access.unshare", { ...share, idempotencyKey: key() }, ruby.token);
    await shutTo("taken back from its manager", diaryFiles, "a colleague", sam.token);
    assert.notEqual((await post("files.read", { fileId: sams, as: "text" }, sam.token)).status, 200);

    // given to everybody, it is a team agent again
    const notes = (await ok("agents.create", { name: "Notes", sharing: "me", idempotencyKey: key() }, olivia)).agent;
    await shutOut(notes.folderId);
    await ok(
      "access.share",
      { resource: { type: "agent", id: notes.agentId }, subject: { kind: "group", id: "grp_everyone" }, level: "use", idempotencyKey: key() },
      olivia,
    );
    await ok("files.list", { folder: notes.folderId }, sam.token);
    assert.ok((await ok("files.list", { folder: notes.folderId }, sam.token)).files.length > 0);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
