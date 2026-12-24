// An agent that was shared with people by name only for use, and whose person left: the Space's owner chooses who has it next, on a real server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootOn, KEYS, PASSWORD, SPACE, type Data, type Reply } from "./agent-folder-rig.ts";

interface Item {
  id: string;
  title: string;
  summary?: string;
  state: string;
  blocks?: Array<{ type: string; data: { options?: Array<{ key: string; label: string }> } }>;
}

test("the owner of the Space chooses who has it next, and nothing opens before that person says yes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agent-left-"));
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
  const key = () => `lb-${++n}`;
  const settle = async () => {
    for (let i = 0; i < 6; i++) await d.hooks!.pump();
  };
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await ok("identity.claim_owner", { code, spaceId: SPACE, username: "olivia", displayName: "Olivia", password: PASSWORD, ...device, keys: KEYS });
    const signed = await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device });
    const olivia = signed.session.token;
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
    const make = async (name: string, ...people: string[]) => {
      const { agent } = await ok("agents.create", { name, sharing: "me", idempotencyKey: key() }, ruby.token);
      await settle();
      for (const id of people)
        await ok("access.share", { resource: { type: "agent", id: agent.agentId }, subject: { kind: "person", id }, level: "use", idempotencyKey: key() }, ruby.token);
      const f = await ok("files.create", { folderId: agent.folderId, name: "hush.txt", content: { text: "RUBY SECRET" }, idempotencyKey: key() }, ruby.token);
      return { ...agent, fileId: f.file.fileId };
    };
    const diary = await make("Diary", sam.id, tess.id);
    const plans = await make("Plans", sam.id);
    const lonely = await make("Lonely", tess.id);
    await make("Hidden"); // hers alone: nobody is asked, nobody hears of it
    await ok("spaces.leave", { confirm: true }, ruby.token);
    await settle();

    const items = async (token: string): Promise<Item[]> => {
      const all = (await ok("tasks.list", { scope: "all" }, token)) as unknown as { tasks: Item[] };
      return Promise.all(
        all.tasks
          .filter((t) => /^(Who takes over|Take over|Delete) /.test(t.title) && !["done", "canceled"].includes(t.state))
          .map(async (t) => ((await ok("tasks.get", { taskId: t.id }, token)) as unknown as { task: Item }).task),
      );
    };
    const item = async (token: string, title: string): Promise<Item> => {
      const found = (await items(token)).filter((t) => t.title === title);
      assert.equal(found.length, 1, `${title}: one open item`);
      return found[0]!;
    };
    const row = (a: { agentId: string }) => ({
      ...(d.db!.all("SELECT ownerId, paused, deletedAt IS NOT NULL AS gone FROM agents_agent WHERE id = ?", a.agentId)[0] as object),
    });
    const reads = async (a: { fileId: string }, token: string) =>
      (await post("files.read", { fileId: a.fileId, as: "text" }, token)).status === 200;
    const changes = async (a: { folderId: string }, token: string) =>
      (await post("files.create", { folderId: a.folderId, name: `new-${++n}.txt`, content: { text: "x" }, idempotencyKey: key() }, token)).status === 200;
    const answer = (taskId: string, to: string, token: string) =>
      post("tasks.act", { taskId, action: "answer", answer: { keys: [to] }, idempotencyKey: key() }, token);
    const press = (taskId: string, action: string, token: string) =>
      post("tasks.act", { taskId, action, idempotencyKey: key() }, token);
    const waits = { ownerId: ruby.id, paused: 1, gone: 0 };

    // who is asked, and what they read
    assert.deepEqual((await items(olivia)).map((t) => t.title).sort(), ["Who takes over Diary?", "Who takes over Lonely?", "Who takes over Plans?"]);
    for (const [who, p] of [["the admin", adam], ["a person it was shared with", sam]] as const)
      assert.deepEqual(await items(p.token), [], `${who} is not asked and does not see the question`);
    const q = await item(olivia, "Who takes over Diary?");
    assert.match(q.summary ?? "", /can already use it and read its files\. .+ will then also be able to change them, and see everything else stored in it\./);
    for (const p of [sam, tess]) assert.equal(await reads(diary, p.token), true, "and that is so");
    const keys = q.blocks?.find((b) => b.type === "question")?.data.options?.map((o) => o.key) ?? [];
    assert.deepEqual([...keys].sort(), [sam.id, tess.id, "delete"].sort(), "only the people ruby shared it with, or delete");
    assert.equal((await post("tasks.get", { taskId: q.id }, adam.token)).status === 200, false, "not even with its number");

    // presses that must do nothing
    for (const [who, id, t] of [["the owner", signed.personId, olivia], ["the admin", adam.id, adam.token]] as const)
      assert.notEqual(
        (await post("access.share", { resource: { type: "agent", id: diary.agentId }, subject: { kind: "person", id }, level: "edit", idempotencyKey: key() }, t)).status,
        200,
        `${who} does not share it with themself`,
      );
    assert.notEqual((await answer(q.id, adam.id, adam.token)).status, 200, "the admin can not answer it");
    assert.notEqual((await post("tasks.assign", { taskId: q.id, assigned: { kind: "person", id: adam.id }, note: "x", idempotencyKey: key() }, olivia)).status, 200, "nor get it handed on");
    await answer(q.id, adam.id, olivia); // somebody ruby never shared it with
    await settle();
    assert.deepEqual(row(diary), waits, "it goes to nobody who was not named");
    assert.deepEqual(await items(adam.token), []);

    // sam says no, tess says yes
    assert.equal((await answer((await item(olivia, "Who takes over Diary?")).id, sam.id, olivia)).status, 200);
    await settle();
    const offer = await item(sam.token, "Take over Diary?");
    assert.deepEqual(row(diary), waits, "chosen is not yet yes");
    assert.equal(await changes(diary, sam.token), false, "sam still only looks, as before");
    assert.notEqual((await press(offer.id, "resolved", olivia)).status, 200, "nobody says yes for sam");
    assert.equal((await press(offer.id, "cannot", sam.token)).status, 200);
    await settle();
    assert.deepEqual(row(diary), waits);
    const again = await item(olivia, "Who takes over Diary?");
    assert.match(again.summary ?? "", /said no/);
    assert.equal((await answer(again.id, tess.id, olivia)).status, 200);
    await settle();
    assert.equal((await press((await item(tess.token, "Take over Diary?")).id, "resolved", tess.token)).status, 200);
    await settle();
    assert.deepEqual(row(diary), { ownerId: tess.id, paused: 0, gone: 0 }, "tess has it and it works again");
    const holder = d.db!.all("SELECT owner_id FROM access_resources WHERE id IN (?, ?)", diary.agentId, diary.folderId) as Array<{ owner_id: string }>;
    assert.deepEqual(holder.map((r) => r.owner_id), [tess.id, tess.id]);
    assert.deepEqual([await reads(diary, tess.token), await changes(diary, tess.token)], [true, true]);
    for (const t of [olivia, adam.token]) assert.equal(await reads(diary, t), false, "it opened for nobody else");
    assert.equal(await changes(diary, sam.token), false);

    // the only named person leaves: the question changes, and only deleting is left
    await ok("spaces.leave", { confirm: true }, tess.token);
    await settle();
    const left = await item(olivia, "Who takes over Lonely?");
    assert.deepEqual(left.blocks?.find((b) => b.type === "question")?.data.options?.map((o) => o.key), ["delete"]);

    // delete
    assert.equal((await answer((await item(olivia, "Who takes over Plans?")).id, "delete", olivia)).status, 200);
    await settle();
    assert.deepEqual(row(plans), waits, "one press does not delete it");
    const sure = await item(olivia, "Delete Plans for good?");
    assert.notEqual((await press(sure.id, "resolved", adam.token)).status, 200, "the admin does not press for the owner");
    assert.equal((await press(sure.id, "cannot", olivia)).status, 200);
    await settle();
    assert.deepEqual(row(plans), waits, "kept");
    assert.equal((await answer((await item(olivia, "Who takes over Plans?")).id, "delete", olivia)).status, 200);
    await settle();
    assert.equal((await press((await item(olivia, "Delete Plans for good?")).id, "resolved", olivia)).status, 200);
    await settle();
    assert.deepEqual(row(plans), { ownerId: ruby.id, paused: 1, gone: 1 });
    for (const t of [olivia, adam.token]) assert.equal(await reads(plans, t), false);

    // nobody who is still here gets it, or its files, back out of Trash, as the question said; sam, who could use it, still reads its name there
    assert.match(q.summary ?? "", /If you delete it, nobody can get it back\./);
    const back: string[] = [];
    for (const [who, t] of [["the owner", olivia], ["the admin", adam.token], ["sam", sam.token]] as const) {
      const bin = await post("agents.trash.list", {}, t);
      if (t !== sam.token && JSON.stringify(bin).includes("Plans")) back.push(`${who} sees it in Trash`);
      const r = await post("agents.restore", { agentId: plans.agentId }, t);
      if (r.status === 200) back.push(`${who} restores it`);
      if ((await post("files.folder.restore", { folderId: plans.folderId }, t)).status === 200) back.push(`${who} restores its folder`);
    }
    assert.deepEqual(back, []);

    // closing the question leaves it as it is
    assert.equal((await post("tasks.transition", { taskId: left.id, to: "canceled", note: "Not now", idempotencyKey: key() }, olivia)).status, 200);
    await settle();
    assert.deepEqual(row(lonely), waits);
    // ruby's private words reached nobody's list
    for (const t of [olivia, adam.token, sam.token]) {
      const all = JSON.stringify(await ok("tasks.list", { scope: "all" }, t));
      assert.ok(!all.includes("Hidden") && !all.includes("RUBY SECRET"));
    }
    // tess left after she had taken Diary over, and sam may still use it: the same question again, now about her
    const second = await item(olivia, "Who takes over Diary?");
    assert.deepEqual(second.blocks?.find((b) => b.type === "question")?.data.options?.map((o) => o.key), [sam.id, "delete"]);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
