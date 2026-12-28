// The folder page's own calls on a real server: a chat started in a folder is that folder's chat, and a colleague does not see it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { maps } from "../ui/src/v2/files/live.ts";
import { bootOn, KEYS, PASSWORD, SPACE, type Data } from "../host/tests/agent-folder-rig.ts";

test("a chat started from a folder's box is listed under that folder, for its person only", async () => {
  const d = await bootOn(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-folder-chats-")));
  const ok = async (cap: string, input: unknown, token?: string): Promise<Data> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: unknown; error?: unknown };
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(b.error)}`);
    return b.data as Data;
  };
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    await ok("identity.claim_owner", { code, spaceId: SPACE, username: "olivia", displayName: "Olivia", password: PASSWORD, ...device, keys: KEYS });
    const olivia = (await ok("identity.sign_in", { username: "olivia", password: PASSWORD, ...device })).session.token as string;
    const invite = await ok("members.invites.create", { role: "rol_member", idempotencyKey: "i1" }, olivia);
    const ruby = (await ok("members.accept", { code: decodeURIComponent(new URL(invite.link).pathname.split("/").pop() ?? ""), username: "ruby", password: PASSWORD, ...device, keys: KEYS })).token as string;
    await d.hooks!.pump();
    const roots = (await ok("files.tree", {}, olivia)).roots as { key: string; folderId?: string }[];
    const home = roots.find((r) => r.key === "personal")!.folderId!;
    const folder = (await ok("files.folder.create", { parentId: home, name: "Website", idempotencyKey: "f1" }, olivia)).folder.folderId as string;

    // a new server: no agent of their own and no AI account, so the box has nobody to offer and the Assistant is not one of them
    const who = maps.get!["files.place.who"]!;
    const offered = (await who.out!(await ok(who.cap, who.input!({}), olivia), {}, undefined, (async (cap: string, i: unknown) => ok(cap, i, olivia)) as never)) as unknown[];
    assert.deepEqual(offered, []);
    await ok("agents.create", { name: "Mira", idempotencyKey: "a1" }, olivia);
    await d.hooks!.pump();
    const agents = (await ok("agents.list", {}, olivia)).agents as { agentId: string; kind?: string }[];
    agents.sort((a) => (a.kind === "assistant" ? 1 : -1));

    const start = maps.act!["files.place.startChat"]!;
    const made = await ok(start.cap, start.input!({ folderId: folder, to: agents[0]!.agentId, text: "Fix the contact form", key: "k1" }), olivia);
    const list = maps.get!["files.place.chats"]!;
    const mine = (await ok(list.cap, list.input!({ folderId: folder }), olivia)).threads as { threadId: string }[];
    assert.deepEqual(mine.map((t) => t.threadId), [made.thread.threadId]);
    const theirs = (await ok(list.cap, list.input!({ folderId: folder }), ruby)).threads as unknown[];
    assert.deepEqual(theirs, []);
  } finally {
    await d.stop();
  }
});
