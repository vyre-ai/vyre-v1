// The Forum on a booted Server Space, through the door each person uses: who reads a post for everyone, for one project and for one person, what their live updates carry, and that a guest is kept out.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { assistantReady, bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let h: Hour;
let aina: Person, ben: Person, gus: Person;

before(async () => {
  h = await bootHour("forum-reach");
  const roles = (await h.owner.call("access.roles.list")).roles as { id: string; name: string }[];
  const make = async (user: string, role: string): Promise<Person> => {
    const p = h.person(user, user, `${user}@firm.test`, `${user} horse battery staple 9`);
    const inv = await h.owner.call("members.invites.create", { role: roles.find((r) => r.name === role)!.id, email: p.email });
    await join(h, p, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
    await assistantReady(p);
    return p;
  };
  aina = h.person("Aina", "aina", "aina@firm.test", "aina horse battery staple 9");
  await join(h, aina, await invite(h, aina.email), { device: "web" });
  await assistantReady(aina);
  ben = await make("ben", "Member");
  gus = await make("gus", "Guest");
});
after(async () => {
  await h.stop();
});

const posted = async (p: Person, after: number): Promise<string[]> =>
  ((await p.call("events.since", { after, limit: 1000 })).events as Any[])
    .filter((e) => e.type === "forum.posted")
    .map((e) => e.payload.postId as string);
const feed = async (p: Person): Promise<string[]> => ((await p.call("forum.feed", {})).posts as Any[]).map((x) => x.postId);
const refused = async (p: Person, cap: string, input: Record<string, unknown>): Promise<string> => {
  const r = await p.attempt(cap, input);
  return r.ok ? "ok" : String((r.error as Any).code);
};

test("posts reach the people who may read them and nobody else", { timeout: 600_000 }, async () => {
  const made = await aina.call("projects.create", { type: "project", title: "Northwind intake", idempotencyKey: "fr-prj" });
  const projectId = made.projectId as string;
  const say = async (body: string, to: Record<string, unknown>, key: string): Promise<string> =>
    (await aina.call("forum.post", { body, ...to, idempotencyKey: key })).post.postId;

  const all = await say("For everyone", { place: "everyone" }, "fr-1");
  const inProject = await say("For the project", { place: "project", projectId }, "fr-2");
  const mine = await say("Only mine", { place: "me" }, "fr-3");
  const key = ["sk", "ant", "b".repeat(32)].join("-");
  const scrubbed = (await aina.call("forum.reply", { postId: all, body: `key ${key}`, idempotencyKey: "fr-4" })).post;
  assert.ok(!scrubbed.body.includes(key), "a key is taken out on the way in");

  assert.equal(await say("Only mine", { place: "me" }, "fr-3"), mine, "the same request sent again is the same post");
  assert.deepEqual((await feed(aina)).sort(), [all, inProject, mine].sort());
  // a project post is read by whoever may open the project: today that is every member of a Team Space, and the Forum answers the same as projects.get
  assert.equal(await refused(ben, "projects.get", { projectId }), "ok");
  assert.deepEqual((await feed(ben)).sort(), [all, inProject].sort());
  assert.equal(await refused(ben, "forum.get", { postId: mine }), "validation.not_found");
  assert.equal(await refused(ben, "forum.reply", { postId: mine, body: "x", idempotencyKey: "fr-5" }), "validation.not_found");
  assert.equal(await refused(ben, "forum.post", { body: "x", place: "project", projectId: "prj_00000000000000000000000000000000", idempotencyKey: "fr-6" }), "validation.not_found");

  // live updates reach the same people: nothing about a post for one person goes to anyone else
  const benHeard = await posted(ben, 0);
  assert.ok(benHeard.includes(all) && benHeard.includes(inProject), "Ben hears of what Ben may read");
  assert.ok(!benHeard.includes(mine), "and not of Aina's own note");
  const ainaHeard = await posted(aina, 0);
  for (const id of [all, inProject, mine]) assert.ok(ainaHeard.includes(id), id);

  assert.equal((await ben.call("forum.react", { postId: inProject, reaction: "thanks" })).post.reactions[0].count, 1);

  // a photo through the real door: the module's own sealed copy, opened by whoever may read the post and by nobody else
  const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]).toString("base64");
  const withPhoto = (await aina.call("forum.post", { body: "", place: "me", files: [{ name: "desk.png", data }], idempotencyKey: "fr-7" })).post;
  const at = { postId: withPhoto.postId, fileId: withPhoto.files[0].fileId };
  assert.equal((await aina.call("forum.file", at)).base64, data);
  assert.equal(await refused(ben, "forum.file", at), "validation.not_found");
  assert.notEqual(await refused(gus, "forum.file", at), "ok");
  // the most a post says it takes goes through the real door, which limits the size of a request
  const most = Buffer.alloc(3 * 1024 * 1024, 7).toString("base64");
  assert.equal(await refused(aina, "forum.post", { body: "x".repeat(2000), place: "me", files: [{ name: "a.bin", data: most }], idempotencyKey: "fr-10" }), "ok");
  assert.notEqual(await refused(gus, "forum.feed", {}), "ok", "a guest does not read the Forum");
  assert.notEqual(await refused(gus, "forum.post", { body: "x", place: "everyone", idempotencyKey: "fr-9" }), "ok");
});
