// A request for a yes is open to who is asked and to the agent that asks. The owner and the admins of the Space read it only when the question is for them (Guard, 25 Dec 2026).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, type Reach, type ToolOut } from "./support/reach-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let r: Reach;
before(async () => { r = await bootReach(); });
after(async () => { await r?.stop(); });

const cards = async (who: string): Promise<Any[]> => ((await r.must(who, "tasks.list", { scope: "all", limit: 200 })).tasks as Any[]).filter((t) => t.kind === "approve");
/** What `run` makes the agent of the member ask: the one new card. */
async function asked(run: () => Promise<ToolOut>, reader = "member"): Promise<string> {
  const had = new Set((await cards(reader)).map((t) => t.id));
  const out = await run();
  const made = (await cards(reader)).filter((t) => !had.has(t.id));
  assert.equal(made.length, 1, `one card: ${out.text.slice(0, 300)}`);
  return made[0].id;
}
/** Everywhere this person meets the card or its words. */
async function meets(who: string, taskId: string, word: string): Promise<string[]> {
  const out: string[] = [];
  const reads: [string, Record<string, unknown>][] = [
    ["tasks.get", { taskId }], ["tasks.history", { taskId }],
    ["tasks.list", { scope: "all", limit: 200 }], ["tasks.list", { scope: "everyone", limit: 200 }], ["tasks.list", { scope: "assigned_by_me", limit: 200 }],
    ["tasks.index", { scope: "everyone" }], ["tasks.index", { scope: "given" }], ["tasks.index", { scope: "everyone", q: word }],
    ["tasks.my_work", {}], ["tasks.needs_you", {}], ["search.query", { q: word }], ["gate.holds.list", {}], ["notifications.list", {}], ["events.list", { limit: 200 }],
  ];
  for (const [cap, input] of reads) {
    const a = await r.as(who, cap, input);
    if (a.status !== 200) continue;
    // the search answers with the word it was asked for
    const said = JSON.stringify(a.data).replaceAll(`"q":"${word}"`, "");
    if (said.includes(word) || said.includes(taskId)) out.push(`${cap} ${JSON.stringify(input)}`);
  }
  return out;
}
const press = (who: string, taskId: string, action = "approve") => r.as(who, "tasks.act", { taskId, action, ...(action === "reject" ? { note: "Not now" } : {}) });
const inAskChat = async (tool: string, input: Record<string, unknown>, agent = r.assistant("member")): Promise<ToolOut> => {
  const t = (await r.must("member", "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
  await r.must("member", "threads.set_mode", { threadId: t, mode: "ask" });
  return (await r.chain("member", [{ k: "x", tool, input: () => input }], undefined, agent, t))["x"]!;
};

// an agent's post goes without a card (Ivan, 26 Dec): what still has to hold is that it reaches its own readers and nobody else
test("a post for two people: the owner and an admin meet none of it", async () => {
  const out = await r.act("member", "forum_post", { topic: "Pair", topicFor: "people", topicPeople: ["usr_sana"], body: "owner-heron words" });
  assert.ok(out.ok, out.text.slice(0, 300));
  const postId = (out.json.data ?? out.json).post.postId as string;
  for (const who of ["owner", "usr_adam", "usr_mia"]) assert.deepEqual(await meets(who, postId, "owner-heron"), [], who);
  assert.equal((await r.as("usr_sana", "forum.get", { postId })).status, 200, "who it is for reads it");
  assert.notEqual((await r.as("owner", "forum.get", { postId })).status, 200);
});

test("a card for two people: the owner and an admin meet nothing of it, before and after the yes", async () => {
  const id = await asked(() => inAskChat("tasks_create", { title: "owner-ibis words", assigned: { kind: "person", id: "usr_sana" } }));
  for (const who of ["owner", "usr_adam", "usr_mia"]) assert.deepEqual(await meets(who, id, "owner-ibis"), [], who);
  for (const who of ["owner", "usr_adam"])
    for (const action of ["approve", "reject"]) assert.notEqual((await press(who, id, action)).status, 200, `${who} can not ${action} it`);
  assert.ok((await meets("member", id, "owner-ibis")).includes(`tasks.get {"taskId":"${id}"}`), "who is asked reads it");
  assert.equal((await press("member", id)).status, 200, "and says yes");
  // a notice comes a moment after the yes
  await r.d.hooks?.pump?.();
  await new Promise((done) => setTimeout(done, 1_500));
  for (const who of ["owner", "usr_adam"]) assert.deepEqual(await meets(who, id, id), [], `${who}: the card stays closed after the yes, though the task it made is an ordinary one`);
});

test("a task made in a chat that asks first is closed to the owner as well", async () => {
  const id = await asked(() => inAskChat("tasks_create", { title: "older-kite", assigned: { kind: "person", id: "usr_noah" } }));
  for (const who of ["owner", "usr_adam"]) assert.deepEqual(await meets(who, id, "older-kite"), [], who);
});

test("handed to the owner, the owner reads it and answers it; the ones before keep no way in", async () => {
  const id = await asked(() => inAskChat("tasks_create", { title: "given-crane", assigned: { kind: "person", id: "usr_noah" } }));
  const give = await r.as("member", "tasks.assign", { taskId: id, slot: "approver", to: { kind: "person", id: "usr_olivia" } });
  assert.equal(give.status, 200, JSON.stringify(give.data).slice(0, 300));
  await r.d.hooks?.pump?.();
  assert.equal((await r.as("owner", "tasks.get", { taskId: id })).status, 200, "the question is for the owner now");
  assert.notEqual((await r.as("usr_adam", "tasks.get", { taskId: id })).status, 200, "and not for an admin");
  const { digest } = (await r.must("owner", "tasks.get", { taskId: id })).task;
  const y = await r.as("owner", "tasks.act", { taskId: id, action: "approve", ...(digest ? { digest } : {}) });
  assert.equal(y.status, 200, JSON.stringify(y.data).slice(0, 300));
});

test("where the company asks its admins, the admins and the owner read the card; where it asks the owner, the admins do not", async () => {
  const rule = (approvers: string) => r.must("owner", "gate.rules.set", { act: "access", scope: "space", mode: "hold", approvers });
  // a company key the member manages too: whoever may share it by hand can be asked, so the rule of the company counts
  const folder = (await r.must("owner", "vault.folders.create", { name: "Shop", scope: "shared" })).folder.id;
  const item = (await r.must("owner", "vault.item.put", { folderId: folder, name: "Shop key", kind: "other", fields: [{ key: "k", value: "v", secret: true }] })).item.id;
  const resource = { type: "vault_item", id: item };
  await r.must("owner", "access.share", { resource, subject: { kind: "person", id: "usr_noah" }, level: "manage" });
  const add = (personId: string) => asked(() => r.act("member", "access_share", { resource, subject: { kind: "person", id: personId }, level: "use" }));
  await rule("role:admin");
  const first = await add("usr_mia");
  for (const who of ["owner", "usr_adam"]) assert.equal((await r.as(who, "tasks.get", { taskId: first })).status, 200, `${who}: the admins are asked`);
  const no = await press("usr_adam", first, "reject");
  assert.equal(no.status, 200, `an admin answers: ${JSON.stringify(no.data).slice(0, 300)}`);
  await rule("owner");
  const second = await add("usr_sana");
  assert.equal((await r.as("owner", "tasks.get", { taskId: second })).status, 200, "the owner is asked");
  assert.notEqual((await r.as("usr_adam", "tasks.get", { taskId: second })).status, 200, "an admin is not");
  assert.equal((await press("owner", second, "reject")).status, 200, "the owner answers");
});

test("whoever made a shared agent meets nothing of what it asks a colleague, also not through the agent", async () => {
  for (const maker of ["usr_mia", "usr_adam", "owner"]) {
    const agent = (await r.must(maker, "agents.create", { name: `Helper of ${maker}`, role: "You help." })).agent.agentId as string;
    await r.must(maker, "access.share", { resource: { type: "agent", id: agent }, subject: { kind: "person", id: "usr_noah" }, level: "use" });
    const word = `maker-otter-${maker.replace("usr_", "")}`;
    const id = await asked(() => inAskChat("tasks_create", { title: word, assigned: { kind: "person", id: "usr_sana" } }, agent));
    assert.deepEqual(await meets(maker, id, word), [], `${maker} made the agent`);
    const told = await r.chain(maker, [{ k: "get", tool: "tasks_get", input: () => ({ taskId: id }) }, { k: "list", tool: "tasks_list", input: () => ({ scope: "all", limit: 100 }) }], undefined, agent);
    assert.ok(told["list"]!.ok, `the agent answers ${maker}`);
    for (const [k, v] of Object.entries(told)) assert.ok(!v.text.includes(word) && !(k === "list" && v.text.includes(id)), `the agent tells ${maker}: ${k} ${v.text.slice(0, 200)}`);
    assert.notEqual((await press(maker, id)).status, 200, `${maker} can not say yes to it`);
    assert.equal((await press("member", id)).status, 200, "who is asked says yes");
    assert.deepEqual(await meets(maker, id, id), [], `${maker}: the card stays closed after the yes`);
    // a post of the same agent for the same two people goes without a card, and its maker meets none of it either
    const said = `maker-heron-${maker.replace("usr_", "")}`;
    const out = (await r.chain("member", [{ k: "x", tool: "forum_post", input: () => ({ topic: `Pair ${said}`, topicFor: "people", topicPeople: ["usr_sana"], body: said }) }], undefined, agent))["x"]!;
    assert.ok(out.ok, out.text.slice(0, 300));
    const postId = (out.json.data ?? out.json).post.postId as string;
    assert.equal((await r.as("usr_sana", "forum.get", { postId })).status, 200, "who it is for reads it");
    assert.deepEqual(await meets(maker, postId, said), [], `${maker} and the post`);
  }
});
