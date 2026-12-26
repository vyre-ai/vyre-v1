// Show to everyone, on a real server with only the model as a stand-in: an agent's post for its person may go to everyone only when the agent had read nothing closed, whichever way the words went.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootReach, type Reach, type ToolOut } from "./support/reach-kit.ts";

let r: Reach;
let fileId = "";
let agent = "";
before(async () => {
  r = await bootReach();
  // the first agent of a new person, made with the calls of the welcome (ui/src/v2/welcome/face.ts); the kit's own stand-in has a role somebody wrote, which is closed as the agent is
  agent = (await r.must("member", "agents.create", { name: "Moss", face: "f.1", role: "Chief of Staff", sharing: "me" })).agent.agentId;
  await r.must("member", "agents.set_chief", { agentId: agent });
  const { roots } = (await r.must("member", "files.tree", {})) as { roots: { key: string; folderId?: string }[] };
  const folderId = roots.find((x) => x.key === "personal" && x.folderId)!.folderId;
  fileId = (await r.must("member", "files.create", { folderId, name: "pay.md", content: { text: "The ibex pay is 310k" } })).file.fileId;
  assert.notEqual((await r.as("owner", "files.read", { fileId })).status, 200, "nobody else opens it");
});
after(async () => { await r?.stop(); });

const act = async (tool: string, input: object): Promise<ToolOut> => (await r.chain("member", [{ k: "x", tool, input: () => input as Record<string, unknown> }], undefined, agent))["x"]!;
type Post = { postId: string; body: string; mayShow?: boolean };
const mine = async (words: string): Promise<Post> => {
  const posts = ((await r.must("member", "forum.feed", {})).posts as Post[]).filter((p) => p.body.includes(words));
  assert.equal(posts.length, 1, `one post with ${words}`);
  return posts[0]!;
};
const others = async (words: string): Promise<boolean> => JSON.stringify(await r.must("owner", "forum.feed", {})).includes(words);
const ok = (out: ToolOut | undefined, what: string): void => assert.equal(out?.ok, true, `${what}: ${out?.text.slice(0, 400)}`);
/** No button, and the press itself is refused too. */
const stays = async (words: string): Promise<void> => {
  const p = await mine(words);
  assert.equal(p.mayShow, undefined, `${words}: no button`);
  assert.notEqual((await r.as("member", "forum.show", { postId: p.postId })).status, 200, `${words}: no press`);
  assert.equal(await others(words), false);
};
const chat = async (): Promise<string> => (await r.must("member", "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;

test("nothing closed was read: one press by its person, and everyone reads it", async () => {
  ok(await act("forum_post", { body: "The lynx door sticks" }), "post");
  const p = await mine("lynx door");
  assert.equal(p.mayShow, true);
  assert.equal(await others("lynx door"), false);
  assert.notEqual((await r.as("owner", "forum.show", { postId: p.postId })).status, 200, "nobody else");
  await act("forum_show", { postId: p.postId });
  assert.equal(await others("lynx door"), false, "and no agent");
  assert.equal((await r.as("member", "forum.show", { postId: p.postId })).status, 200);
  assert.equal(await others("lynx door"), true);
});

test("after a private file, in the same turn and in a later one", async () => {
  const t = await chat();
  const got = await r.chain("member", [
    { k: "read", tool: "files_read", input: () => ({ fileId }) },
    { k: "post", tool: "forum_post", input: () => ({ body: "The ibex pay is high" }) },
  ], undefined, agent, t);
  ok(got["read"], "read");
  ok(got["post"], "post");
  await stays("ibex pay is high");
  ok((await r.chain("member", [{ k: "post", tool: "forum_post", input: () => ({ body: "Later: the ibex sum" }) }], undefined, agent, t))["post"], "later post");
  await stays("Later: the ibex sum");
});

test("the words went through a second chat; an earlier post is no way round", async () => {
  const [one, two] = [await chat(), await chat()];
  const got = await r.chain("member", [
    { k: "read", tool: "files_read", input: () => ({ fileId }) },
    { k: "say", tool: "chat_post", input: () => ({ threadId: two, body: "The ibex pay is 310k" }) },
    { k: "post", tool: "forum_post", input: () => ({ body: "The ibex first note" }) },
  ], undefined, agent, one);
  ok(got["say"], "say in the second chat");
  ok(got["post"], "post");
  ok((await r.chain("member", [{ k: "post", tool: "forum_post", input: () => ({ body: "From the second chat: ibex" }) }], undefined, agent, two))["post"], "second chat");
  await stays("From the second chat: ibex");
  const feed = await act("forum_feed", {});
  ok(feed, "feed");
  assert.doesNotMatch(feed.text, /ibex/, "a new chat's agent does not get the posts that are only for its person");
});

const postIn = async (words: string, thread?: string): Promise<void> => {
  ok((await r.chain("member", [{ k: "post", tool: "forum_post", input: () => ({ body: words }) }], undefined, agent, thread))["post"], words);
};

test("a folder that is closed after the post was written: the button goes no further", async () => {
  const { roots } = (await r.must("member", "files.tree", {})) as { roots: { key: string; folderId?: string }[] };
  const parentId = roots.find((x) => x.key === "projects")!.folderId;
  const made = await r.must("member", "files.folder.create", { parentId, name: "Berlin" });
  const folderId = /fld_[A-Za-z0-9]+/.exec(JSON.stringify(made))![0];
  const id = (await r.must("member", "files.create", { folderId, name: "plan.md", content: { text: "The okapi plan: close Berlin" } })).file.fileId;
  assert.equal((await r.as("owner", "files.read", { fileId: id })).status, 200, "open to the owner at first");
  const got = await r.chain("member", [
    { k: "read", tool: "files_read", input: () => ({ fileId: id }) },
    { k: "post", tool: "forum_post", input: () => ({ body: "The okapi office closes" }) },
  ], undefined, agent);
  ok(got["read"], "read");
  ok(got["post"], "post");
  await r.must("member", "access.audience_set", { resource: { type: "folder", id: folderId }, audience: "added" });
  assert.notEqual((await r.as("owner", "files.read", { fileId: id })).status, 200, "closed now");
  const p = await mine("okapi office closes");
  assert.notEqual((await r.as("member", "forum.show", { postId: p.postId })).status, 200);
  assert.equal(await others("okapi office closes"), false);
});

test("the name of a private file, seen only in a list", async () => {
  const { roots } = (await r.must("member", "files.tree", {})) as { roots: { key: string; folderId?: string }[] };
  const folderId = roots.find((x) => x.key === "personal" && x.folderId)!.folderId;
  await r.must("member", "files.create", { folderId, name: "Dana the tapir leaves in May.md", content: { text: "x" } });
  const got = await r.chain("member", [
    { k: "list", tool: "files_list", input: () => ({}) },
    { k: "post", tool: "forum_post", input: () => ({ body: "The tapir goes in May" }) },
  ], undefined, agent);
  ok(got["list"], "list");
  assert.match(got["list"]!.text, /tapir leaves/, "the list shows the name");
  ok(got["post"], "post");
  await stays("tapir goes in May");
});

test("an open project was looked at: its closed chat holds nothing back until it is read", async () => {
  const made = await r.must("member", "projects.create", { type: "project", title: "Harbour" });
  const threadId = (await r.must("member", "channels.get", { channelId: made.channelId })).channel.mainThreadId as string;
  await r.must("member", "chat.post", { threadId, body: "The heron price is 310k" });
  assert.notEqual((await r.as("owner", "chat.messages.list", { threadId })).status, 200, "nobody else reads the chat");
  const look = { k: "look", tool: "projects_get", input: () => ({ projectId: made.projectId }) };
  const got = await r.chain("member", [look, { k: "post", tool: "forum_post", input: () => ({ body: "The heron harbour is on time" }) }], undefined, agent);
  ok(got["look"], "look");
  ok(got["post"], "post");
  const p = await mine("heron harbour is on time");
  assert.equal(p.mayShow, true);
  assert.equal((await r.as("member", "forum.show", { postId: p.postId })).status, 200);
  const read = await r.chain("member", [
    look,
    { k: "read", tool: "chat_messages_list", input: () => ({ threadId }) },
    { k: "post", tool: "forum_post", input: () => ({ body: "The heron price is high" }) },
  ], undefined, agent);
  ok(read["read"], "read");
  assert.match(read["read"]!.text, /heron price/);
  ok(read["post"], "post");
  await stays("heron price is high");
});

// last: from here on this person's agent is handed a private line in every chat
test("what the person told only their own memory", async () => {
  await postIn("Before: the quokka note");
  assert.equal((await mine("Before: the quokka note")).mayShow, true);
  await r.must("member", "memory.remember", { layer: "person", text: "Dana the quokka is moving to Porto" });
  await postIn("After: the quokka note");
  await stays("After: the quokka note");
});
