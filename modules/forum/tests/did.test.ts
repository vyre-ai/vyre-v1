// What one agent did in the Forum: nobody learns from it, in words or in numbers, about a place they may not open.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, failed, harness, ME, OUTSIDE } from "../fixtures/harness.ts";
import type { Who } from "../fixtures/harness.ts";
import { keepReadsIn } from "../../../host/src/seams/answer-kept.ts";
import { outsidePlace, takeReads } from "../../../host/src/seams/answer-reads.ts";

const CALLS = "prj_calls",
  SECRET = "prj_secret",
  ROOK = { agentId: "agt_rook" },
  GUEST = "usr_guest";

/** rook posted once and answered once in Calls, posted in Secret, and wrote one note only for its person; every one was thanked. */
async function world() {
  const w = harness({
    projects: { [CALLS]: [ME, ALINA], [SECRET]: [ME, GUEST] },
    guests: [GUEST],
    threads: { thr_calls: { projectId: CALLS, reach: "project", people: [ME, ALINA] }, thr_secret: { projectId: SECRET, reach: "project", people: [ME] }, thr_other: { projectId: CALLS, reach: "project", people: [ALINA] } },
  });
  const inCalls = w.agent(ME, "thr_calls");
  const say = async (cap: string, input: Record<string, unknown>, who: Who | string): Promise<string> => {
    w.advance(1);
    return (await w.call(cap, input, who)).post.postId;
  };
  const calls = await say("forum.post", { body: "Calls are sorted", place: "project", projectId: CALLS }, inCalls);
  const asked = await say("forum.post", { body: "Who did this?", place: "project", projectId: CALLS }, ALINA);
  const answer = await say("forum.reply", { postId: asked, body: "I did" }, inCalls);
  const secret = await say("forum.post", { body: "The secret price", place: "project", projectId: SECRET }, w.agent(ME, "thr_secret"));
  const note = await say("forum.post", { body: "Only for you", place: "me" }, inCalls);
  for (const postId of [calls, answer, secret, note]) await w.call("forum.react", { postId, reaction: "thanks" });
  await w.call("forum.react", { postId: calls, reaction: "agree" }, ALINA);
  return { w, calls, answer, secret, note };
}
const seen = (r: { posts: number; answers: number; thanks: number; did: { postId: string }[] }) => [r.posts, r.answers, r.thanks, r.did.map((p) => p.postId)];

test("the person the agent works for sees all it did, newest first, with the thanks it got", async () => {
  const { w, calls, answer, secret, note } = await world();
  assert.deepEqual(seen(await w.call("forum.did", ROOK)), [3, 1, 4, [note, secret, answer, calls]]);
});

test("a colleague outside a project sees no line from it, and no number that gives it away", async () => {
  const { w, calls, answer } = await world();
  assert.deepEqual(seen(await w.call("forum.did", ROOK, ALINA)), [1, 1, 2, [answer, calls]]);
});

test("someone who left the project stops seeing it here too", async () => {
  const { w } = await world();
  w.leave(CALLS, ALINA);
  assert.deepEqual(seen(await w.call("forum.did", ROOK, ALINA)), [0, 0, 0, []]);
});

test("a guest has no Forum, and so no page of what an agent did in it", async () => {
  const { w } = await world();
  assert.equal(await failed(w.call("forum.did", ROOK, GUEST)), "permission.no_grant");
});

test("an agent in another chat gets only what everyone in that chat may read, and never a note for one person", async () => {
  const { w, calls, answer } = await world();
  assert.deepEqual(seen(await w.call("forum.did", ROOK, w.agent(ME, "thr_other"))), [1, 1, 2, [answer, calls]]);
  assert.equal(await failed(w.call("forum.did", ROOK, w.agent(ME))), "permission.no_grant", "one without a chat reads nothing");
});

test("the numbers count as read for an agent, also when the page it got holds no line of that place", async () => {
  const { w } = await world();
  const readIn = outsidePlace(ME);
  keepReadsIn(null); // what was read outlives a test: start from nothing
  const r = await w.call("forum.did", { ...ROOK, limit: 1 }, { id: OUTSIDE, kind: "agent", actingFor: ME, readIn });
  assert.deepEqual([r.posts, r.answers, r.did.map((p: { projectId: string }) => p.projectId)], [2, 1, [SECRET]]);
  assert.deepEqual(takeReads(readIn, OUTSIDE, ME).map((x) => x.id).sort(), [CALLS, SECRET]);
});

test("it comes in pages, and a page never repeats or skips a line", async () => {
  const { w, calls, answer, secret, note } = await world();
  const got: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await w.call("forum.did", { ...ROOK, limit: 1, ...(cursor ? { cursor } : {}) });
    got.push(...r.did.map((p: { postId: string }) => p.postId));
    cursor = r.next;
  } while (cursor);
  assert.deepEqual(got, [note, secret, answer, calls]);
});
