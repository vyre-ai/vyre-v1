// What only the person a private agent belongs to may do, on a real server: say yes to a request for it, hand it over, take something out of its folder, take access away. And an Assistant is given to
// nobody, and being given any private agent is never full control of its folder.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownAgent } from "../../fixtures/own-agent.ts";
import { bootOn, KEYS, PASSWORD, SPACE, type Data, type Reply } from "./agent-folder-rig.ts";

test("only the agent's own person approves, hands over, moves out and takes access away", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-person-"));
  const d = await bootOn(dir);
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
  const refused = async (what: string, cap: string, input: Record<string, unknown>, token: string): Promise<void> => {
    const r = await post(cap, input, token);
    assert.ok(r.status === 403 || r.status === 404, `${what}: ${r.status} ${JSON.stringify(r.error)}`);
  };
  const key = () => `ap-${++n}`;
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
    const olivia = (await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })).session.token;
    const join = async (username: string, role: string): Promise<{ token: string; id: string }> => {
      const invite = await ok("members.invites.create", { role, idempotencyKey: key() }, olivia);
      const inviteCode = decodeURIComponent(new URL(invite.link).pathname.split("/").pop() ?? "");
      const j = await ok("members.accept", { code: inviteCode, username, password: PASSWORD, ...device, keys: KEYS });
      return { token: j.token, id: j.personId };
    };
    const ruby = await join("ruby", "rol_member");
    const sam = await join("sam", "rol_member");
    const tess = await join("tess", "rol_member");
    const adam = await join("adam", "rol_admin");
    const team = (await ok("agents.create", { name: "Scout", idempotencyKey: key() }, olivia)).agent;
    const diary = (await ok("agents.create", { name: "Diary", sharing: "me", idempotencyKey: key() }, ruby.token)).agent;
    await d.hooks!.pump();
    type A = { id: string; folderId: string };
    const assistantOf = (): A =>
      d.db!.all(`SELECT id, folderId FROM agents_agent WHERE ownerId = ? AND kind = 'assistant'`, ruby.id)[0] as A;
    await ownAgent((cap, input) => ok(cap, input, ruby.token));
    await d.hooks!.pump();
    const assistant = assistantOf();

    const put = async (folderId: string, name: string): Promise<string> =>
      (await ok("files.create", { folderId, name, content: { text: "RUBY SECRET" }, idempotencyKey: key() }, ruby.token))
        .file.fileId;
    const reads = async (fileId: string, token: string) =>
      (await post("files.read", { fileId, as: "text" }, token)).status === 200;
    const share = (agentId: string, personId: string, level: string, token = ruby.token) =>
      ok(
        "access.share",
        { resource: { type: "agent", id: agentId }, subject: { kind: "person", id: personId }, level, idempotencyKey: key() },
        token,
      );

    // saying yes to a request
    for (const [name, agentId, folderId] of [
      ["only me agent", diary.agentId, diary.folderId],
      ["Assistant", assistant.id, assistant.folderId],
    ] as const) {
      const file = await put(folderId, "secret.txt");
      const ask = () => ({ resource: { type: "agent", id: agentId }, level: "view", idempotencyKey: key() });
      // somebody who never met the agent reads the same answer as for an agent that is not there
      const strange = async (id: string): Promise<unknown> => {
        const r = await post("access.request", { ...ask(), resource: { type: "agent", id } }, tess.token);
        assert.equal(r.status, 200, `${name}: a stranger asks`);
        return { ...(r as unknown as { data?: { request?: object } }).data?.request, id: "", taskId: "", at: 0, resource: "" };
      };
      assert.deepEqual(await strange(agentId), await strange("agt_nobodyhasthis1"), `${name}: the answer says it is there`);
      // Ruby brings it into a channel with Sam: now Sam knows it, and still may not open it
      await ok("channels.create", { name: `room-${++n}`, visibility: "invite", memberIds: [sam.id], agentIds: [agentId], idempotencyKey: key() }, ruby.token);
      const asked = await ok("access.request", ask(), sam.token);
      const requestId = (asked as unknown as { request: { id: string } }).request.id;
      const waits = async (token: string): Promise<boolean> =>
        JSON.stringify((await ok("access.requests.list", { state: "waiting" }, token)).requests).includes(requestId);
      assert.equal(await waits(ruby.token), true, `${name}: its person is asked`);
      for (const [who, token] of [["an admin", adam.token], ["the owner of the Space", olivia]] as const)
        assert.equal(await waits(token), false, `${name}: ${who} is not asked`);
      for (const [who, token] of [["an admin", adam.token], ["the owner of the Space", olivia]] as const)
        await refused(`${name}: ${who} says yes`, "access.requests.approve", { requestId }, token);
      assert.equal(await reads(file, sam.token), false, `${name}: nobody was let in`);
      const yes = await post("access.requests.approve", { requestId }, ruby.token);
      // an Assistant is given to nobody, not even by its own person saying yes to a request
      assert.equal(yes.status, name === "only me agent" ? 200 : 422, `${name}: ${JSON.stringify(yes.error)}`);
      assert.equal(await reads(file, sam.token), name === "only me agent", name);
    }

    const given = await post(
      "access.share",
      { resource: { type: "agent", id: assistant.id }, subject: { kind: "person", id: tess.id }, level: "manage", idempotencyKey: key() },
      ruby.token,
    );
    assert.equal(given.status, 422, "an Assistant cannot be shared");

    // a request made while the agent was open to everybody: once it is its person's alone, an admin who was on the list then says nothing
    const notes = (await ok("agents.create", { name: "Notes", idempotencyKey: key() }, olivia)).agent;
    const everyone = { resource: { type: "agent", id: notes.agentId }, subject: { kind: "group", id: "grp_everyone" } };
    await ok("agents.set_owner", { agentId: notes.agentId, ownerId: ruby.id }, olivia);
    await d.hooks!.pump();
    const early = await ok(
      "access.request",
      { resource: { type: "agent", id: notes.agentId }, level: "manage", idempotencyKey: key() },
      sam.token,
    );
    const earlyId = (early as unknown as { request: { id: string } }).request.id;
    const listed = async (token: string): Promise<boolean> =>
      JSON.stringify((await ok("access.requests.list", { state: "waiting" }, token)).requests).includes(earlyId);
    assert.equal(await listed(adam.token), true, "while it is open to everybody an admin is asked too");
    await ok("access.unshare", everyone, ruby.token);
    await d.hooks!.pump();
    await refused("an admin says yes to the older request", "access.requests.approve", { requestId: earlyId }, adam.token);

    // being given the agent is never full control of its folder
    await share(diary.agentId, sam.id, "manage");
    await ok("files.create", { folderId: diary.folderId, name: "sams.md", content: { text: "x" }, idempotencyKey: key() }, sam.token);
    const passedOn = await post(
      "access.share",
      { resource: { type: "folder", id: diary.folderId }, subject: { kind: "person", id: tess.id }, level: "view", idempotencyKey: key() },
      sam.token,
    );
    assert.ok(passedOn.status === 403 || passedOn.status === 404, `never full control: ${passedOn.status} ${JSON.stringify(passedOn.error)}`);

    // taking access away
    await share(diary.agentId, tess.id, "use");
    const file = await put(diary.folderId, "keep.txt");
    await refused(
      "sam takes tess's access",
      "access.unshare",
      { resource: { type: "agent", id: diary.agentId }, subject: { kind: "person", id: tess.id } },
      sam.token,
    );
    assert.equal(await reads(file, tess.token), true);

    // taking something out
    const sub = (await ok("files.folder.create", { parentId: diary.folderId, name: "deep", idempotencyKey: key() }, ruby.token))
      .folder.folderId;
    for (const [who, token] of [["sam, who may manage", sam.token], ["an admin", adam.token]] as const) {
      await refused(`${who} moves a file out`, "files.move", { fileId: file, toFolderId: team.folderId }, token);
      await refused(`${who} moves a folder out`, "files.folder.move", { folderId: sub, toParentId: team.folderId }, token);
      await refused(
        `${who} moves the whole folder`,
        "files.folder.move",
        { folderId: diary.folderId, toParentId: team.folderId },
        token,
      );
    }
    await ok("files.move", { fileId: file, toFolderId: sub }, sam.token);
    await ok("files.copy", { fileId: file, toFolderId: team.folderId, name: "copy.txt", idempotencyKey: key() }, sam.token);
    await ok("files.move", { fileId: file, toFolderId: team.folderId }, ruby.token);

    // "bring back" is not a way out either
    const kept = await put(diary.folderId, "kept.txt");
    const elsewhere = { fileId: kept, toFolderId: team.folderId };
    assert.equal((await post("files.restore", elsewhere, sam.token)).status, 422, "it was never in the Trash");
    await ok("files.delete", { fileId: kept }, sam.token);
    await refused("sam brings a file back elsewhere", "files.restore", elsewhere, sam.token);
    await ok("files.restore", elsewhere, ruby.token);
    await d.hooks!.pump();
    // where the file list says it is, access says so too
    assert.equal(await reads(kept, olivia), true, "its own person brought it into the team folder");

    // suspended is not gone: nobody hands the agent over or says yes for its person
    const meet = (agentId: string, personId: string, token: string) =>
      ok("channels.create", { name: `room-${++n}`, visibility: "invite", memberIds: [personId], agentIds: [agentId], idempotencyKey: key() }, token);
    const askFor = (agentId: string, token: string) =>
      post("access.request", { resource: { type: "agent", id: agentId }, level: "view", idempotencyKey: key() }, token);
    // asking about a hidden thing answers like asking about one that is not there: with a waiting request, so the answer tells nothing
    assert.equal((await askFor(diary.agentId, adam.token)).status, 200, "an admin who never met it hears nothing from asking");
    await meet(diary.agentId, adam.id, ruby.token);
    const waiting = await ok(
      "access.request",
      { resource: { type: "agent", id: diary.agentId }, level: "view", idempotencyKey: key() },
      adam.token,
    );
    const waitingId = (waiting as unknown as { request: { id: string } }).request.id;
    await ok("members.suspend", { personId: ruby.id, idempotencyKey: key() }, adam.token);
    await refused("an admin takes over a suspended person's agent", "agents.set_owner", { agentId: diary.agentId, ownerId: adam.id }, adam.token);
    await refused("the owner of the Space does", "agents.set_owner", { agentId: diary.agentId, ownerId: adam.id }, olivia);
    await refused("an admin says yes for them", "access.requests.approve", { requestId: waitingId }, adam.token);
    await ok("members.reactivate", { personId: ruby.id, idempotencyKey: key() }, adam.token);
    ruby.token = (await ok("identity.sign_in", { username: "ruby", password: PASSWORD, ...device })).session.token;

    // gone for good is not up for grabs either
    const own = (await ok("agents.create", { name: "Journal", sharing: "me", idempotencyKey: key() }, tess.token)).agent;
    await d.hooks!.pump();
    const page = (await ok("files.create", { folderId: own.folderId, name: "p.txt", content: { text: "TESS" }, idempotencyKey: key() }, tess.token))
      .file.fileId;
    await meet(own.agentId, sam.id, tess.token);
    const older = await ok(
      "access.request",
      { resource: { type: "agent", id: own.agentId }, level: "view", idempotencyKey: key() },
      sam.token,
    );
    await ok("members.remove", { personId: tess.id, plan: [] }, adam.token);
    await d.hooks!.pump();
    await refused("an admin takes over a removed person's agent", "agents.set_owner", { agentId: own.agentId, ownerId: adam.id }, adam.token);
    await refused(
      "an admin says yes for a removed person",
      "access.requests.approve",
      { requestId: (older as unknown as { request: { id: string } }).request.id },
      adam.token,
    );
    for (const token of [adam.token, olivia, sam.token]) assert.equal(await reads(page, token), false, "nobody reads it");

    // handing it over
    const last = await put(diary.folderId, "last.txt");
    for (const [who, token, ownerId] of [
      ["the owner of the Space", olivia, adam.id],
      ["an admin", adam.token, adam.id],
      ["sam, who may manage", sam.token, sam.id],
    ] as const)
      await refused(`${who} takes it over`, "agents.set_owner", { agentId: diary.agentId, ownerId }, token);
    await ok("agents.set_owner", { agentId: diary.agentId, ownerId: sam.id }, ruby.token);
    assert.equal(await reads(last, sam.token), true, "the new person reads at once");
    assert.equal(await reads(last, ruby.token), false, "the old one no longer does");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
