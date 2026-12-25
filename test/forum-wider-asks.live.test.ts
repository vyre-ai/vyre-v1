// An agent's Forum post that others would read, on a real server with only the model as a stand-in: its person sees one card with where it goes, who reads it and every word, and one press posts it as theirs.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootReach, type Reach, type ToolOut } from "./support/reach-kit.ts";

let r: Reach;
before(async () => { r = await bootReach(); });
after(async () => { await r?.stop(); });

type Card = { id: string; title: string; kind: string; blocks: { data: Record<string, unknown> }[] };
const cards = async (who = "member"): Promise<Card[]> => ((await r.must(who, "tasks.list", { scope: "all", limit: 100 })).tasks as Card[]).filter((c) => c.kind === "approve");
const asked = async (input: Record<string, unknown>): Promise<{ out: ToolOut; made: Card[] }> => {
  const had = new Set((await cards()).map((c) => c.id));
  const out = await r.act("member", "forum_post", input);
  return { out, made: (await cards()).filter((c) => !had.has(c.id)) };
};
const press = (who: string, taskId: string, action = "approve") => r.as(who, "tasks.act", { taskId, action, ...(action === "reject" ? { note: "Not now" } : {}) });
const feed = async (who: string): Promise<string> => JSON.stringify(await r.must(who, "forum.feed", {}));
const times = (text: string, words: string): number => text.split(words).length - 1;

test("a post for everyone waits for its person, shows its readers and every word, and one press posts it once, as the person", async () => {
  const body = `The office is closed on Friday. ${"Bring your keys home. ".repeat(40)}Last words.`;
  const { out, made } = await asked({ place: "everyone", body });
  assert.equal(made.length, 1, out.text.slice(0, 400));
  const taskId = made[0]!.id;
  assert.match(made[0]!.title, /ost this in the Forum, for everyone who works here/);
  const { task } = await r.must("member", "tasks.get", { taskId });
  assert.ok(JSON.stringify(task).includes("Last words."), "the card holds the end of a long post");
  assert.equal(times(await feed("owner"), "closed on Friday"), 0, "nothing is up before the press");

  assert.notEqual((await press("owner", taskId)).status, 200, "somebody else can not press it");
  await r.act("member", "tasks_act", { taskId, action: "approve" });
  assert.equal(times(await feed("owner"), "closed on Friday"), 0, "neither can the agent");

  const yes = await press("member", taskId);
  assert.equal(yes.status, 200, JSON.stringify(yes.data).slice(0, 400));
  const posts = (await r.must("owner", "forum.feed", {})).posts as { body: string; by: { kind: string; id: string } }[];
  const mine = posts.filter((p) => p.body.includes("closed on Friday"));
  assert.equal(mine.length, 1);
  assert.deepEqual([mine[0]!.by.kind, mine[0]!.by.id], ["person", "usr_noah"]);
  await press("member", taskId);
  assert.equal(((await r.must("owner", "forum.feed", {})).posts as { body: string }[]).filter((p) => p.body.includes("closed on Friday")).length, 1, "a second press posts nothing");
});

test("no place named: it goes up at once, for the person alone", async () => {
  const { out, made } = await asked({ body: "A note about the zebra lease." });
  assert.equal(out.ok, true, out.text.slice(0, 400));
  assert.equal(made.length, 0);
  assert.match(await feed("member"), /zebra lease/);
  assert.doesNotMatch(await feed("owner"), /zebra lease/);
});

test("a no posts nothing", async () => {
  const { made } = await asked({ place: "everyone", body: "The walrus budget." });
  assert.equal((await press("member", made[0]!.id, "reject")).status, 200);
  assert.doesNotMatch(await feed("member"), /walrus budget/);
});

test("a project the person can no longer open when they press is refused", async () => {
  const p = await r.must("owner", "projects.create", { type: "project", title: "Harbour" });
  await r.must("owner", "projects.members.set", { projectId: p.projectId, principal: "usr_noah", role: "member" });
  const { out, made } = await asked({ place: "project", projectId: p.projectId, body: "The heron quote is in." });
  assert.equal(made.length, 1, out.text.slice(0, 400));
  assert.match(made[0]!.title, /in the Forum of the project "Harbour"/);
  await r.must("owner", "projects.members.remove", { projectId: p.projectId, principal: "usr_noah" });
  assert.equal((await r.as("member", "projects.get", { projectId: p.projectId })).status, 200, "off its list, an ordinary project is still open to everyone who works here");
  await r.must("owner", "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
  assert.notEqual((await r.as("member", "projects.get", { projectId: p.projectId })).status, 200, "now it is closed");
  await press("member", made[0]!.id);
  assert.doesNotMatch(await feed("owner"), /heron quote/);
});

test("a topic for some people names them, and they read it after the press", async () => {
  const { out, made } = await asked({ topic: "Keys", topicFor: "people", topicPeople: ["usr_olivia"], body: "The otter key is with me." });
  assert.equal(made.length, 1, out.text.slice(0, 400));
  assert.match(made[0]!.title, /in the new Forum topic "Keys", for Olivia[^"]* and you/);
  assert.equal((await press("member", made[0]!.id)).status, 200);
  assert.match(await feed("owner"), /otter key/);
  assert.doesNotMatch(await feed("usr_sana"), /otter key/);
});
