// An agent in an outside app has no chat, so Vyre cannot know what it has read: it counts as marked (lead, 22 Dec). On a booted daemon with a scripted MCP client: it has the right to share a
// file, and the share still waits for a person's yes, also with a standing allow. The same owner's own press does not.
import assert from "node:assert/strict";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

const INIT = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } };

withOutsideSpace("an outside app's agent that may share a file waits for a person's yes before anyone gets it", async (s, owner) => {
  const c = new Client(`${s.d.url}/mcp`, {}, "Probe (Claude Code)");
  const { agentId } = await signIn(s, c, owner);
  await c.rpc("initialize", INIT);
  const roots = expectStatus(await s.call("files.tree", owner, {}), 200, "files.tree").roots as Array<{ key: string; folderId?: string }>;
  const folderId = roots.find((r) => r.key === "personal" && r.folderId)!.folderId;
  const made = expectStatus(await s.call("files.create", owner, { idempotencyKey: "oa-file", folderId, name: "Q3.txt", content: { text: "ours" } }), 200, "files.create") as { file?: { fileId?: string; id?: string }; fileId?: string };
  const fileId = (made.file?.fileId ?? made.file?.id ?? made.fileId)!;
  const resource = { type: "file", id: fileId };
  expectStatus(await s.call("access.share", owner, { idempotencyKey: "oa-own", resource, subject: { kind: "agent", id: agentId }, level: "edit" }), 200, "the owner's own share is not held");
  expectStatus(await s.call("gate.allow.set", owner, { idempotencyKey: "oa-allow", act: "authority", target: "*", agentId, days: 30 }), 200, "gate.allow.set");

  const held = async (): Promise<string[]> =>
    (expectStatus(await s.call("gate.holds.list", owner, { states: ["held"] }), 200, "gate.holds.list").holds as Array<{ capability?: string; cap?: string }>).map((h) => h.capability ?? h.cap ?? "?");
  const before = (await held()).length;
  const answer = (await c.tool("use_tool", { name: "access_share", arguments: { resource, subject: { kind: "person", id: "usr_tess" }, level: "view", idempotencyKey: "oa-out" } })).json.result;
  assert.equal((await held()).length, before + 1, `the share went through with no question: ${JSON.stringify(answer).slice(0, 600)}`);

  // a channel the agent manages: adding a person has no question of its own, so only this rule makes it wait
  const chan = expectStatus(await s.call("channels.create", owner, { idempotencyKey: "oa-chan", name: "outside", visibility: "invite" }), 200, "channels.create") as { channel?: { channelId?: string; id?: string }; channelId?: string };
  const channelId = (chan.channel?.channelId ?? chan.channel?.id ?? chan.channelId)!;
  expectStatus(await s.call("access.share", owner, { idempotencyKey: "oa-mgr", resource: { type: "channel", id: channelId }, subject: { kind: "agent", id: agentId }, level: "manage" }), 200, "manage the channel");
  const had = (await held()).length;
  const added = (await c.tool("use_tool", { name: "channels_members_add", arguments: { channelId, personIds: ["usr_tess"], idempotencyKey: "oa-add" } })).json.result;
  assert.equal((await held()).length, had + 1, `a person was added with no question: ${JSON.stringify(added).slice(0, 600)}`);

  // a private file moved or copied into a folder Tess reads gives Tess the words in it
  const root = folderId!;
  const file = async (name: string): Promise<string> => {
    const f = expectStatus(await s.call("files.create", owner, { idempotencyKey: `oa-${name}`, folderId: root, name: `${name}.txt`, content: { text: "private" } }), 200, "files.create") as { file?: { fileId?: string; id?: string }; fileId?: string };
    const id = (f.file?.fileId ?? f.file?.id ?? f.fileId)!;
    expectStatus(await s.call("access.share", owner, { idempotencyKey: `oa-s-${name}`, resource: { type: "file", id }, subject: { kind: "agent", id: agentId }, level: "edit" }), 200, "share the file");
    return id;
  };
  const team = expectStatus(await s.call("files.folder.create", owner, { idempotencyKey: "oa-team", parentId: root, name: "Team" }), 200, "files.folder.create") as { folder?: { folderId?: string; id?: string }; folderId?: string };
  const toFolderId = (team.folder?.folderId ?? team.folder?.id ?? team.folderId)!;
  for (const [kind, id, level] of [["person", "usr_tess", "view"], ["agent", agentId, "edit"]] as const)
    expectStatus(await s.call("access.share", owner, { idempotencyKey: `oa-f-${kind}`, resource: { type: "folder", id: toFolderId }, subject: { kind, id }, level }), 200, "share the folder");
  for (const name of ["files_move", "files_copy"]) {
    const fileId = await file(name);
    const count = (await held()).length;
    const out = (await c.tool("use_tool", { name, arguments: { fileId, toFolderId, idempotencyKey: `oa-do-${name}` } })).json.result;
    assert.equal((await held()).length, count + 1, `${name} went through with no question: ${JSON.stringify(out).slice(0, 600)}`);
  }

  // moving your own private chat: the project's real people decide, and they are read as the owner
  const project = async (title: string): Promise<string> => {
    const p = expectStatus(await s.call("projects.create", owner, { idempotencyKey: `oa-p-${title}`, title, type: "project" }), 200, "projects.create") as { project?: { projectId?: string; id?: string }; projectId?: string };
    const id = (p.project?.projectId ?? p.project?.id ?? p.projectId)!;
    expectStatus(await s.call("access.share", owner, { idempotencyKey: `oa-pa-${title}`, resource: { type: "project", id }, subject: { kind: "agent", id: agentId }, level: "manage" }), 200, "share the project");
    return id;
  };
  const move = async (title: string, projectId: string): Promise<{ waited: number; answer: string; moved: boolean }> => {
    const t = expectStatus(await s.call("threads.start", owner, { idempotencyKey: `oa-t-${title}`, kind: "chat", agentIds: [agentId], title }), 200, "threads.start") as { thread?: { threadId?: string; id?: string }; threadId?: string };
    const threadId = (t.thread?.threadId ?? t.thread?.id ?? t.threadId)!;
    expectStatus(await s.call("access.share", owner, { idempotencyKey: `oa-ta-${title}`, resource: { type: "thread", id: threadId }, subject: { kind: "agent", id: agentId }, level: "manage" }), 200, "share the chat");
    const count = (await held()).length;
    const out = (await c.tool("use_tool", { name: "threads_move", arguments: { threadId, projectId, idempotencyKey: `oa-mv-${title}` } })).json.result;
    const after = expectStatus(await s.call("threads.get", owner, { threadId }), 200, "threads.get") as { thread?: { projectId?: string } };
    return { waited: (await held()).length - count, answer: JSON.stringify(out).slice(0, 600), moved: after.thread?.projectId === projectId };
  };
  const mine = await move("mine", await project("Only me"));
  assert.ok(mine.moved, `the chat did not move: ${mine.answer}`);
  assert.equal(mine.waited, 0, `my own chat into my own project asked: ${mine.answer}`);
  const open = await project("Open");
  const page = expectStatus(await s.call("projects.get", owner, { projectId: open }), 200, "projects.get") as { project?: { recordId?: string } };
  const recordId = page.project?.recordId;
  assert.ok(recordId, "the project has a page of its own");
  expectStatus(await s.call("access.audience_set", owner, { idempotencyKey: "oa-open", resource: { type: "record", id: recordId }, audience: "space" }), 200, "open the page to the company");
  const opened = await move("opened", open);
  assert.ok(opened.moved, `the chat did not move: ${opened.answer}`);
  assert.equal(opened.waited, 0, `a page opened to the company names nobody new for a chat: ${opened.answer}`);
  const both = await project("With Tess");
  expectStatus(await s.call("projects.members.set", owner, { idempotencyKey: "oa-tess", projectId: both, principal: "usr_tess", role: "member" }), 200, "projects.members.set");
  const wider = await move("wider", both);
  assert.equal(wider.waited, 1, `my chat reached Tess with no question: ${wider.answer}`);
});
