// Two goals with the same title, on a real server: the helper of one can not open the files of the other, and a stranger's words in the name of one folder do not follow into the other goal.
import assert from "node:assert/strict";
import test from "node:test";
import { joinGuest } from "./guest-channel-kit.ts";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { chat, fresh, key, qs, turn, world } from "./carried-words-kit.ts";
import type { World } from "./carried-words-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const owner = (w: World) => async (cap: string, i: object): Promise<Any> => ok(w.d, w.owner.token, cap as never, { ...key(), ...i } as never);
const goal = async (w: World, more: object): Promise<string> =>
  (await owner(w)("goals.create", { title: "Before", leadAgentId: w.agent, deadline: Date.now() + 90 * 86_400_000, finish: { kind: "owner", line: "done" }, start: true, ...more })).goal.id;

test("the helper of a goal can not read the files of another goal with the same title", { timeout: 300_000 }, () => world(async (w) => {
  const call = owner(w);
  const folder = async (goalId: string): Promise<string> => (await call("goals.folder", { goalId })).folderId;
  const first = await goal(w, {});
  const { fileId } = (await call("files.create", { folderId: await folder(first), name: "plan.md", content: { text: "only for the first goal" } })).file;
  const second = await goal(w, { helpers: [{ kind: "person", id: w.noah.id }] });
  const noah = as(w.d, w.noah.token);
  assert.equal((await noah("files.list", { folder: await folder(second) })).status, 200, "the premise: the helper opens the folder of their own goal");
  assert.notEqual((await noah("files.read", { fileId })).status, 200, "the helper of the second goal reads a file of the first");
}));

test("a goal does not take over a folder somebody made by hand: private files stay private, and a folder shared earlier gets no files of the goal", { timeout: 300_000 }, () => world(async (w) => {
  const call = owner(w);
  const noah = as(w.d, w.noah.token);
  const folder = async (goalId: string): Promise<string> => (await call("goals.folder", { goalId })).folderId;
  const put = async (folderId: string): Promise<string> => (await call("files.create", { folderId, name: "plan.md", content: { text: "310k" } })).file.fileId;
  const helpers = [{ kind: "person", id: w.noah.id }];
  const parentId = (await call("files.folder.get", { folderId: await folder(await goal(w, {})) })).folder.parentId;
  const byHand = async (name: string): Promise<string> => (await call("files.folder.create", { parentId, name })).folder.folderId;
  // one with the goal's title, one with the number the second goal of a title would get
  const secret = [await put(await byHand("Salaries")), await put(await byHand("Before 2"))];
  for (const title of ["Salaries", "Before"]) {
    const own = await folder(await goal(w, { title, helpers }));
    assert.equal((await noah("files.list", { folder: own })).status, 200, "the premise: the helper opens the folder of their goal");
  }
  for (const fileId of secret) assert.notEqual((await noah("files.read", { fileId })).status, 200, "the helper reads a private file");
  const shared = await byHand("Offers");
  await call("access.share", { resource: { type: "folder", id: shared }, subject: { kind: "person", id: w.noah.id }, level: "view" });
  assert.equal((await noah("files.read", { fileId: await put(shared) })).status, 200, "the premise: the folder is shared");
  const fileId = await put(await folder(await goal(w, { title: "Offers" })));
  assert.notEqual((await noah("files.read", { fileId })).status, 200, "somebody who is not on the goal reads its file");
}));

test("a goal renamed after a stranger's words leaves no warning on another goal that had the same title", { timeout: 300_000 }, () => world(async (w) => {
  const call = owner(w);
  const [first, second] = [await goal(w, {}), await goal(w, {})];
  const partners = (await call("channels.create", { name: "partners", visibility: "public", memberIds: [], agentIds: [w.agent] })).channel;
  const guest = await joinGuest(w.d, (await call("threads.invite_guest", { threadId: partners.mainThreadId, email: "gwen@example.com", level: "reply" })).link, "gwen", "Gwen");
  await pumped(w.d, "the guest is in", async () => ((await as(w.d, guest.token)("channels.get", { channelId: partners.channelId })).status === 200 ? true : null));
  await ok(w.d, guest.token, "chat.post", { threadId: partners.mainThreadId, body: "strangerwords", ...key() });
  const before = new Set((await qs(w)).map((t) => t.id));
  await turn(w, await fresh(w), ["chat_messages_list", { threadId: partners.mainThreadId }], ["goals_update", { goalId: first, title: "strangerwords" }]);
  for (const t of (await qs(w)).filter((x) => !before.has(x.id))) await call("tasks.act", { taskId: t.id, action: "approve" });
  await pumped(w.d, "the first goal is renamed", async () => ((await call("goals.get", { goalId: first })).goal.title === "strangerwords" ? true : null));
  const marked = async (goalId: string): Promise<boolean> => {
    const reader = await chat(w);
    assert.match(await turn(w, reader, ["goals_get", { goalId }]), /"goal"/, "the premise: the goal was opened");
    return w.d.db!.all("SELECT 1 FROM gate_taint WHERE thread_id = ?", reader).length > 0;
  };
  assert.deepEqual([await marked(first), await marked(second)], [true, false], "the warning is on the renamed goal only");
}));
