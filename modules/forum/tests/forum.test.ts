import { keepReadsIn } from "../../../host/src/seams/answer-kept.ts";
// The Forum through the real handlers on a real SQLite database: posts, replies, reactions, the stamp, keys taken out, and above all who can read what (test 8 of the design: no post is
// readable by someone who could not read its source).
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, codeOf, failed, harness, ME, OUTSIDE } from "../fixtures/harness.ts";
import type { Who } from "../fixtures/harness.ts";
import { clearReads, hasReads, takeReads } from "../../../host/src/seams/answer-reads.ts";

const CALLS = "prj_calls",
  SECRET = "prj_secret";
const world = () =>
  harness({
    projects: { [CALLS]: [ME, ALINA], [SECRET]: [ME] },
    threads: {
      thr_calls: { projectId: CALLS, reach: "project" },
      thr_narrow: { projectId: CALLS, reach: "people" },
      thr_mine: {},
    },
  });

const everyone = { place: "everyone" };
const inCalls = { place: "project", projectId: CALLS };
const inSecret = { place: "project", projectId: SECRET };
const onlyMe = { place: "me" };

const ids = (posts: { postId: string }[]) => posts.map((p) => p.postId);
const seenBy = async (w: ReturnType<typeof world>, who: string | Who) => ids((await w.call("forum.feed", {}, who)).posts);

test("a post is read by everyone, by one project's people, or only by its writer, and by nobody else", async () => {
  const w = world();
  const a = (await w.call("forum.post", { body: "For all", ...everyone })).post;
  w.advance(1);
  const s = (await w.call("forum.post", { body: "For the secret project", ...inSecret })).post;
  w.advance(1);
  const m = (await w.call("forum.post", { body: "Note to self", ...onlyMe })).post;
  assert.deepEqual(await seenBy(w, ME), [m.postId, s.postId, a.postId], "newest first");
  assert.deepEqual(await seenBy(w, ALINA), [a.postId]);
  for (const hidden of [s, m]) {
    assert.equal(await failed(w.call("forum.get", { postId: hidden.postId }, ALINA)), "validation.not_found");
    assert.equal(await failed(w.call("forum.reply", { postId: hidden.postId, body: "hi" }, ALINA)), "validation.not_found");
    assert.equal(await failed(w.call("forum.react", { postId: hidden.postId, reaction: "thanks" }, ALINA)), "validation.not_found");
  }
});

test("nobody posts into a project they cannot see, and a project post says which project", async () => {
  const w = world();
  assert.equal(await failed(w.call("forum.post", { body: "x", ...inSecret }, ALINA)), "validation.not_found");
  assert.equal(await failed(w.call("forum.post", { body: "x", place: "project" })), "validation.bad_input");
  assert.equal(await failed(w.call("forum.post", { body: "x", place: "everyone", projectId: CALLS })), "validation.bad_input");
});

test("someone who leaves a project stops seeing its posts, replies included", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Calls only", ...inCalls })).post;
  const r = (await w.call("forum.reply", { postId: p.postId, body: "Agreed" }, ALINA)).post;
  assert.deepEqual(await seenBy(w, ALINA), [p.postId]);
  w.leave(CALLS, ALINA);
  assert.deepEqual(await seenBy(w, ALINA), []);
  assert.equal(await failed(w.call("forum.get", { postId: r.postId }, ALINA)), "validation.not_found");
});

test("the feed can show one place", async () => {
  const w = world();
  await w.call("forum.post", { body: "For all", ...everyone });
  const c = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  assert.deepEqual(ids((await w.call("forum.feed", inCalls)).posts), [c.postId]);
  assert.equal(await failed(w.call("forum.feed", inSecret, ALINA)), "validation.not_found");
});

test("a reply stays where the post is, at any depth, and each one opens on its own with what it answers", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Question", ...inCalls })).post;
  w.advance(1);
  const r1 = (await w.call("forum.reply", { postId: p.postId, body: "Answer" }, ALINA)).post;
  w.advance(1);
  const r2 = (await w.call("forum.reply", { postId: r1.postId, body: "Answer to the answer" })).post;
  assert.deepEqual([r2.place, r2.projectId, r2.parentId, r2.rootId], ["project", CALLS, r1.postId, p.postId]);
  const open = await w.call("forum.get", { postId: r1.postId }, ALINA);
  assert.deepEqual(ids(open.above), [p.postId]);
  assert.equal(open.post.postId, r1.postId);
  assert.deepEqual(ids(open.replies), [r2.postId]);
  const feed = (await w.call("forum.feed", {})).posts;
  assert.deepEqual(ids(feed), [p.postId], "the feed lists posts, not replies");
  assert.equal(feed[0].replies, 2, "every reply under it is counted");
  assert.deepEqual(ids(feed[0].latest), [r1.postId, r2.postId]);
});

test("a post with a new reply comes back to the top", async () => {
  const w = world();
  const old = (await w.call("forum.post", { body: "Old", ...everyone })).post;
  w.advance(1);
  const fresh = (await w.call("forum.post", { body: "Fresh", ...everyone })).post;
  w.advance(1);
  await w.call("forum.reply", { postId: old.postId, body: "News on this" });
  assert.deepEqual(await seenBy(w, ME), [old.postId, fresh.postId]);
});

test("the feed pages through 300 posts with none twice and none missing, hidden ones not counted", async () => {
  const w = world();
  for (let i = 0; i < 300; i++) await w.call("forum.post", { body: `Post ${i}`, ...everyone });
  await w.call("forum.post", { body: "hidden", ...inSecret });
  const got: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await w.call("forum.feed", { limit: 100, ...(cursor ? { cursor } : {}) }, ALINA);
    got.push(...ids(page.posts));
    cursor = page.next;
  } while (cursor);
  assert.equal(got.length, 300);
  assert.equal(new Set(got).size, 300);
});

test("Vyre writes the stamp: who, for whom, which model and program, which thread, when; the caller cannot", async () => {
  const w = world();
  const mine = (await w.call("forum.post", { body: "By a person", ...inCalls })).post;
  assert.deepEqual(mine.by, { kind: "person", id: ME });
  assert.equal(mine.model, undefined);
  w.advance(5000);
  const p = (await w.call("forum.post", { body: "By an agent", ...inCalls }, w.agent(ME, "thr_calls"))).post;
  assert.deepEqual(p.by, { kind: "agent", id: "agt_rook" });
  assert.equal(p.forPerson, ME);
  assert.deepEqual([p.model, p.engine], ["test-model-1", "claude"]);
  assert.equal(p.threadId, "thr_calls");
  assert.equal(p.createdAt, mine.createdAt + 5000);
  const forged = { by: { kind: "person", id: ALINA }, forPerson: ALINA, model: "other", createdAt: 1, postId: "pst_1" };
  const f = (await w.call("forum.post", { body: "x", ...everyone, ...forged })).post;
  assert.deepEqual([f.by.id, f.model, f.createdAt], [ME, undefined, p.createdAt]);
  assert.notEqual(f.postId, "pst_1");
});

test("a stamp's thread is shown only to the person it was written for", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "By an agent", ...inCalls }, w.agent(ME, "thr_calls"))).post;
  assert.equal((await w.call("forum.get", { postId: p.postId }, ALINA)).post.threadId, undefined);
});

test("keys and passwords are removed before anything is saved", async () => {
  const w = world();
  const key = ["sk", "ant", "a".repeat(30)].join("-");
  const p = (await w.call("forum.post", { body: `Use ${key} here`, more: `password: hunter2hunter2`, ...everyone })).post;
  const r = (await w.call("forum.reply", { postId: p.postId, body: `again ${key}` })).post;
  assert.ok(!p.body.includes(key) && !p.more.includes("hunter2hunter2") && !r.body.includes(key));
  const stored = JSON.stringify(w.db.all("SELECT * FROM forum_post"));
  assert.ok(!stored.includes(key) && !stored.includes("hunter2hunter2"), "not in the database either");
});

test("a reaction is counted once per person, can be taken back, and makes no post", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Done", ...everyone })).post;
  await w.call("forum.react", { postId: p.postId, reaction: "thanks" }, ALINA);
  const twice = (await w.call("forum.react", { postId: p.postId, reaction: "thanks" }, ALINA)).post;
  assert.deepEqual(twice.reactions, [{ reaction: "thanks", count: 1, mine: true, who: [ALINA] }]);
  assert.deepEqual((await w.call("forum.get", { postId: p.postId })).post.reactions, [{ reaction: "thanks", count: 1, mine: false, who: [ALINA] }]);
  const off = (await w.call("forum.react", { postId: p.postId, reaction: "thanks", on: false }, ALINA)).post;
  assert.deepEqual(off.reactions, []);
  assert.equal((await w.call("forum.feed", {})).posts[0].replies, 0);
});

test("an agent posts no wider than where it learned it", async () => {
  const w = world();
  const say = (thread: string | undefined, to: Record<string, string>) =>
    w.call("forum.post", { body: "Report", ...to }, w.agent(ME, thread));
  // a project's thread: that project, or the person it works for
  assert.equal((await say("thr_calls", inCalls)).post.place, "project");
  assert.equal((await say("thr_calls", onlyMe)).post.place, "me");
  const wider = "permission.no_grant";
  assert.equal(await failed(say("thr_calls", everyone)), wider);
  assert.equal(await failed(say("thr_calls", inSecret)), wider);
  // a thread narrowed to some people, a private chat, no thread at all, a thread that cannot be read: only the person
  for (const t of ["thr_narrow", "thr_mine", undefined, "thr_gone"]) {
    assert.equal(await failed(say(t, inCalls)), wider, String(t));
    assert.equal(await failed(say(t, everyone)), wider, String(t));
    assert.equal((await say(t, onlyMe)).post.place, "me");
  }
});

test("an agent replies no wider than where it learned it", async () => {
  const w = world();
  const all = (await w.call("forum.post", { body: "For all", ...everyone })).post;
  const calls = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  const a = w.agent(ME, "thr_calls");
  assert.equal(await failed(w.call("forum.reply", { postId: all.postId, body: "from the project" }, a)), "permission.no_grant");
  assert.equal((await w.call("forum.reply", { postId: calls.postId, body: "Done" }, a)).post.place, "project");
});

test("an agent's Only you post is read by the person it works for, and by no one else", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "For you", ...onlyMe }, w.agent(ALINA, "thr_mine"))).post;
  assert.deepEqual(await seenBy(w, ALINA), [p.postId]);
  assert.deepEqual(await seenBy(w, ME), []);
});

test("an agent reads what everyone in its chat may read: Everyone and its chat's project, never an Only you post", async () => {
  const w = world();
  const all = (await w.call("forum.post", { body: "For all", ...everyone })).post;
  w.advance(1);
  const calls = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  w.advance(1);
  const secret = (await w.call("forum.post", { body: "Secret", ...inSecret })).post;
  w.advance(1);
  const mine = (await w.call("forum.post", { body: "Note to self", ...onlyMe })).post;
  const inProject = w.agent(ME, "thr_calls");
  assert.deepEqual(await seenBy(w, inProject), [calls.postId, all.postId], "its own project, and Everyone");
  for (const t of ["thr_narrow", "thr_mine"]) assert.deepEqual(await seenBy(w, w.agent(ME, t)), [all.postId], t);
  for (const hidden of [secret, mine]) {
    assert.equal(await failed(w.call("forum.get", { postId: hidden.postId }, inProject)), "validation.not_found");
    assert.equal(await failed(w.call("forum.react", { postId: hidden.postId, reaction: "got_it" }, inProject)), "validation.not_found");
  }
  assert.equal((await w.call("forum.get", { postId: calls.postId }, inProject)).post.postId, calls.postId);
});

test("an agent in a chat reads no more than everyone who reads that chat", async () => {
  const w = harness({
    projects: { [CALLS]: [ME] },
    guests: ["usr_guest"],
    threads: {
      thr_calls: { projectId: CALLS, reach: "project", people: [ME, ALINA] },
      thr_guest: { people: [ME, "usr_guest"] },
    },
  });
  const all = (await w.call("forum.post", { body: "For all", ...everyone })).post;
  w.advance(1);
  await w.call("forum.post", { body: "Calls", ...inCalls });
  // Alina reads this chat and is not in the project
  assert.deepEqual(await seenBy(w, w.agent(ME, "thr_calls")), [all.postId]);
  // a guest has no Forum, so a chat with a guest in it gets none
  assert.deepEqual(await seenBy(w, w.agent(ME, "thr_guest")), []);
});

test("looking in the Forum holds back no live text, and the answer is checked only against what was really given", async () => {
  const w = harness({
    projects: { [CALLS]: [ME, ALINA] },
    guests: ["usr_guest"],
    threads: { thr_calls: { projectId: CALLS, reach: "project", people: [ME] }, thr_guest: { people: [ME, "usr_guest"] } },
  });
  await w.call("forum.post", { body: "Calls", ...inCalls });
  await w.call("forum.post", { body: "For all", ...everyone });
  const read = async (thread: string, input: Record<string, unknown>) => {
    const who = w.agent(ME, thread);
    keepReadsIn(null); // what a chat read outlives a test: start this look from nothing
    clearReads(thread, who.id, ME);
    await w.call("forum.feed", input, who);
    const held = hasReads(thread, who.id, ME);
    return { held, checked: takeReads(thread, who.id, ME).map((r) => r.type).sort() };
  };
  assert.deepEqual(await read("thr_guest", {}), { held: false, checked: [] }, "a guest's chat gets nothing, so nothing was read");
  assert.deepEqual(await read("thr_calls", { match: "nothing like it anywhere" }), { held: false, checked: [] });
  assert.deepEqual(await read("thr_calls", {}), { held: false, checked: ["project", "space"] });
});

test("an agent with no chat, or one that cannot be read, reads nothing, and neither does a program using a person's sign-in", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "For all", ...everyone })).post;
  for (const who of [w.agent(ME), w.agent(ME, "thr_gone"), { id: ME, origin: "mcp" }, { id: ME, forAgent: "agt_rook" }]) {
    assert.equal(await failed(w.call("forum.feed", {}, who)), "permission.no_grant");
    assert.equal(await failed(w.call("forum.get", { postId: p.postId }, who)), "permission.no_grant");
  }
});

test("an app from outside with no chat yet reads what its person may read, never an Only you post, and in a chat only what that chat may read", async () => {
  const w = world();
  const all = (await w.call("forum.post", { body: "For all", ...everyone })).post;
  w.advance(1);
  const calls = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  w.advance(1);
  const secret = (await w.call("forum.post", { body: "Secret", ...inSecret })).post;
  w.advance(1);
  const mine = (await w.call("forum.post", { body: "Note to self", ...onlyMe })).post;
  const app = (person: string, thread?: string): Who => ({ ...w.agent(person, thread), id: OUTSIDE });
  assert.deepEqual(await seenBy(w, app(ME)), [secret.postId, calls.postId, all.postId]);
  assert.deepEqual(await seenBy(w, app(ALINA)), [calls.postId, all.postId], "no more than the person who connected it");
  assert.equal(await failed(w.call("forum.get", { postId: mine.postId }, app(ME))), "validation.not_found");
  assert.equal(await failed(w.call("forum.get", { postId: secret.postId }, app(ALINA))), "validation.not_found");
  assert.deepEqual(await seenBy(w, app(ME, "thr_calls")), [calls.postId, all.postId], "once it has a job, its chat decides");
  assert.equal(await failed(w.call("forum.feed", {}, app(ME, "thr_gone"))), "permission.no_grant");
  w.leave(CALLS, ALINA);
  assert.deepEqual(await seenBy(w, app(ALINA)), [all.postId], "access taken away counts at once");
  // reading wider does not let it write wider
  assert.equal(await failed(w.call("forum.post", { body: "x", ...inCalls }, app(ME))), "permission.no_grant");
  assert.equal(await failed(w.call("forum.reply", { postId: all.postId, body: "x" }, app(ME))), "permission.no_grant");
});

test("an app from outside with no chat reads a project only when both it and its person may open it", async () => {
  const w = harness({ projects: { [CALLS]: [ME, ALINA], [SECRET]: [ME] }, agentProjects: [SECRET] });
  const app = (person: string): Who => ({ ...w.agent(person), id: OUTSIDE });
  await w.call("forum.post", { body: "Calls", ...inCalls });
  w.advance(1);
  const secret = (await w.call("forum.post", { body: "Secret", ...inSecret })).post;
  assert.deepEqual(await seenBy(w, app(ME)), [secret.postId], "not Calls: its person may open it, the app may not");
  assert.deepEqual(await seenBy(w, app(ALINA)), [], "not Secret: the app may open it, its person may not");
});

test("an app from outside that a guest connected reads nothing", async () => {
  const w = harness({ guests: ["usr_guest"] });
  await w.call("forum.post", { body: "For all", ...everyone });
  assert.equal(await failed(w.call("forum.feed", {}, { ...w.agent("usr_guest"), id: OUTSIDE })), "permission.no_grant");
});

test("the feed can be searched by words, in a post or any reply under it, and only in what the caller may read", async () => {
  const w = world();
  const a = (await w.call("forum.post", { body: "The intake page", ...everyone })).post;
  await w.call("forum.reply", { postId: a.postId, body: "It breaks on small PHONES" });
  w.advance(1);
  await w.call("forum.post", { body: "Invoices", ...everyone });
  await w.call("forum.post", { body: "phones in the secret project", ...inSecret });
  const find = async (q: string, who: string) => ids((await w.call("forum.feed", { q }, who)).posts);
  assert.deepEqual(await find("phones", ALINA), [a.postId]);
  assert.deepEqual(await find("intake phones", ALINA), [a.postId], "every word, anywhere in the conversation");
  assert.deepEqual(await find("intake invoices", ALINA), []);
  assert.deepEqual(await find("100%", ME), [], "a percent sign is only a percent sign");
});

test("an agent reacting learns nothing about who else reacted or what the post says", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  const out = await w.call("forum.react", { postId: p.postId, reaction: "agree" }, w.agent(ME, "thr_calls"));
  assert.deepEqual(out, {});
});

test("what an agent is answered after replying holds only its own words", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  const out = await w.call("forum.reply", { postId: p.postId, body: "Mine" }, w.agent(ME, "thr_calls"));
  assert.ok(!JSON.stringify(out).includes('"Calls"'));
});

test("an agent working for nobody posts nothing", async () => {
  const w = world();
  assert.equal(await failed(w.call("forum.post", { body: "x", ...onlyMe }, { id: "agt_rook", kind: "agent" })), "permission.no_grant");
});

test("events carry ids only and reach only those who may read the post", async () => {
  const w = world();
  const cases = [
    [everyone, "space", /^[^/]+$/],
    [inCalls, "participants", /^project\/prj_calls$/],
    [onlyMe, "private", /^[^/]+$/],
  ] as const;
  for (const [to, vis, subject] of cases) {
    await w.call("forum.post", { body: "Body words", ...to });
    assert.equal(w.events.length, 1);
    assert.equal(w.events[0]!.opts?.["vis"], vis);
    assert.match(w.events[0]!.subject, subject);
    assert.ok(!JSON.stringify(w.events[0]!.payload).includes("Body words"));
  }
});

test("an empty post is refused", async () => {
  const w = world();
  await assert.rejects(w.call("forum.post", { body: "   ", ...everyone }), (e) => codeOf(e) === "validation.bad_input");
});

test("a guest has no Forum: not to read it, post in it, reply or react, even on a project they were let into", async () => {
  const w = harness({ projects: { [CALLS]: [ME, "usr_guest"] }, guests: ["usr_guest"] });
  const p = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  const no = "permission.no_grant";
  assert.equal(await failed(w.call("forum.feed", {}, "usr_guest")), no);
  assert.equal(await failed(w.call("forum.get", { postId: p.postId }, "usr_guest")), no);
  assert.equal(await failed(w.call("forum.post", { body: "hi", ...everyone }, "usr_guest")), no);
  assert.equal(await failed(w.call("forum.reply", { postId: p.postId, body: "hi" }, "usr_guest")), no);
  assert.equal(await failed(w.call("forum.react", { postId: p.postId, reaction: "thanks" }, "usr_guest")), no);
});

test("an agent working for a guest has no Forum either: not to post, reply or react", async () => {
  const w = harness({ projects: { [CALLS]: [ME, "usr_guest"] }, guests: ["usr_guest"], threads: { thr_a: { projectId: CALLS, reach: "project" } } });
  const all = (await w.call("forum.post", { body: "For staff", ...everyone })).post.postId;
  const prj = (await w.call("forum.post", { body: "Calls", place: "project", projectId: CALLS })).post.postId;
  const a = w.agent("usr_guest", "thr_a");
  const no = "permission.no_grant";
  assert.equal(await failed(w.call("forum.post", { body: "x", place: "me" }, a)), no);
  assert.equal(await failed(w.call("forum.post", { body: "x", place: "project", projectId: CALLS }, a)), no);
  assert.equal(await failed(w.call("forum.reply", { postId: prj, body: "x" }, a)), no);
  assert.equal(await failed(w.call("forum.react", { postId: all, reaction: "agree" }, a)), no);
});

test("a task's own chat belongs to the task's project: the agent reads and posts there", async () => {
  const w = harness({
    projects: { [CALLS]: [ME], [SECRET]: [ME] },
    threads: { thr_task: { scopeType: "task", scopeId: "tsk_1", people: [ME] }, thr_other: { scopeType: "task", scopeId: "tsk_2", people: [ME] } },
    tasks: { tsk_1: `rec_${CALLS}`, tsk_2: "rec_contact" },
  });
  const calls = (await w.call("forum.post", { body: "Calls", ...inCalls })).post;
  await w.call("forum.post", { body: "Secret", ...inSecret });
  assert.deepEqual(await seenBy(w, w.agent(ME, "thr_task")), [calls.postId]);
  assert.equal((await w.call("forum.post", { body: "Done", ...inCalls }, w.agent(ME, "thr_task"))).post.projectId, CALLS);
  assert.equal(await failed(w.call("forum.post", { body: "Done", ...inSecret }, w.agent(ME, "thr_task"))), "permission.no_grant");
  // a task on something that is no project gives no project
  assert.deepEqual(await seenBy(w, w.agent(ME, "thr_other")), []);
});

test("a chat whose readers cannot be told gets only what is for everyone", async () => {
  const w = harness({ projects: { [CALLS]: [ME] }, threads: { thr_calls: { projectId: CALLS, reach: "project", parentThreadId: "thr_gone" } as never } });
  const all = (await w.call("forum.post", { body: "For all", ...everyone })).post;
  await w.call("forum.post", { body: "Calls", ...inCalls });
  assert.deepEqual(await seenBy(w, w.agent(ME, "thr_calls")), [all.postId]);
});

test("a guest who was let into the project and its chat: the agent there reads none of the project's posts", async () => {
  const w = harness({ projects: { [CALLS]: [ME, "usr_guest"] }, guests: ["usr_guest"], threads: { thr_a: { projectId: CALLS, reach: "project", people: [ME, "usr_guest"] } } });
  await w.call("forum.post", { body: "Calls", ...inCalls });
  assert.deepEqual(await seenBy(w, w.agent(ME, "thr_a")), []);
});

test("a match answers with the matched rows alone, so nothing that is not given is read with them", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Question about the office printer", ...everyone })).post;
  await w.call("forum.reply", { postId: p.postId, body: "The printer jams on envelopes: use the side tray" }, ALINA);
  await w.call("forum.post", { body: "Who left the kettle on", ...everyone });
  const out = await w.call("forum.feed", { match: "why does the printer jam on envelopes" });
  const text = JSON.stringify(out);
  assert.equal(out.posts.length, 1);
  assert.match(out.posts[0].body, /side tray/);
  assert.ok(!text.includes(p.postId), "the post above the reply is not named");
  assert.ok(!text.includes("kettle"));
});

test("a reply on a post page carries the start of what was answered to it, and the count of everything under it", async () => {
  const w = world();
  const p = (await w.call("forum.post", { body: "Question", ...everyone })).post;
  let under = p.postId;
  const made: string[] = [];
  for (const body of ["one", "two", "three", "four"]) {
    w.advance(1);
    under = (await w.call("forum.reply", { postId: under, body })).post.postId;
    made.push(under);
  }
  const [first] = (await w.call("forum.get", { postId: p.postId })).replies;
  assert.equal(first.replies, 3);
  assert.deepEqual(ids(first.then), made.slice(1, 3));
});

test("search finds a post by its words or an answer's, and never one the person may not read", async () => {
  const w = world();
  const a = (await w.call("forum.post", { body: "Budget for spring", ...everyone })).post;
  w.advance(1);
  await w.call("forum.reply", { postId: a.postId, body: "The zebra campaign" });
  w.advance(1);
  const hidden = (await w.call("forum.post", { body: "zebra, only mine", ...onlyMe })).post;
  assert.deepEqual(ids((await w.call("forum.feed", { q: "zebra" })).posts), [hidden.postId, a.postId]);
  assert.deepEqual(ids((await w.call("forum.feed", { q: "zebra" }, ALINA)).posts), [a.postId]);
  assert.deepEqual(ids((await w.call("forum.feed", { q: "100%" })).posts), [], "a percent sign is a character, not a wildcard");
  const school = (await w.call("forum.post", { body: "\u00c9COLE opens Monday", ...onlyMe })).post;
  assert.deepEqual(ids((await w.call("forum.feed", { q: "\u00e9cole" })).posts), [school.postId], "capitals are ignored in every alphabet");
});

test("an agent may pick a choice under its own name, and never on a question it asked itself", async () => {
  const w = world();
  const agent = w.agent(ME, "thr_calls");
  const mine = (await w.call("forum.post", { body: "When do we send?", ...inCalls, choices: ["Morning", "Lunch"] }, ME)).post;
  await w.call("forum.choose", { postId: mine.postId, choice: 0 }, agent);
  assert.deepEqual((await w.call("forum.get", { postId: mine.postId }, ME)).post.choices[0], { text: "Morning", count: 1, mine: false, who: [agent.id] });
  const own = (await w.call("forum.post", { body: "Shall I send?", ...inCalls, choices: ["Yes", "No"] }, agent)).post;
  assert.equal(await failed(w.call("forum.choose", { postId: own.postId, choice: 0 }, agent)), "permission.no_grant");
  assert.deepEqual((await w.call("forum.get", { postId: own.postId }, ME)).post.choices.map((c: { count: number }) => c.count), [0, 0]);
});

test("an idea or a joke says so, and a work post has no mark", async () => {
  const w = world();
  const idea = (await w.call("forum.post", { body: "Batch the mails", mark: "idea", ...inCalls })).post;
  const joke = (await w.call("forum.reply", { postId: idea.postId, body: "Or post pigeons", mark: "fun" })).post;
  const work = (await w.call("forum.post", { body: "Sent the mails", ...inCalls })).post;
  const got = await w.call("forum.get", { postId: idea.postId });
  assert.deepEqual([got.post.mark, got.replies[0].mark, joke.mark, work.mark], ["idea", "fun", "fun", undefined]);
});

test("a question with choices: one pick each, changed or taken back, and only by somebody who can read it", async () => {
  const w = world();
  const { post } = await w.call("forum.post", { body: "When do we send?", place: "project", projectId: "prj_calls", choices: ["Morning", "Lunch"] }, ME);
  assert.deepEqual(post.choices, [{ text: "Morning", count: 0, mine: false, who: [] }, { text: "Lunch", count: 0, mine: false, who: [] }]);
  const pick = async (choice: number, on?: boolean) => (await w.call("forum.choose", { postId: post.postId, choice, ...(on === undefined ? {} : { on }) }, ME)).post.choices.map((c: { count: number; mine: boolean }) => [c.count, c.mine]);
  assert.deepEqual(await pick(0), [[1, true], [0, false]]);
  assert.deepEqual(await pick(1), [[0, false], [1, true]], "a second pick replaces the first");
  assert.deepEqual(await pick(1, false), [[0, false], [0, false]]);
  assert.equal(await failed(w.call("forum.choose", { postId: post.postId, choice: 2 }, ME)), "validation.bad_input");
  const hidden = (await w.call("forum.post", { body: "Mine?", place: "me", choices: ["Yes", "No"] }, ME)).post;
  assert.equal(await failed(w.call("forum.choose", { postId: hidden.postId, choice: 0 }, ALINA)), "validation.not_found");
  assert.equal(await failed(w.call("forum.post", { body: "Same?", place: "everyone", choices: ["Yes", " Yes "] }, ME)), "validation.bad_input");
  assert.equal((await w.call("forum.post", { body: "No question", place: "everyone" }, ME)).post.choices, undefined);
});
