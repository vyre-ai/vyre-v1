// The screen's live maps against the Forum's real handlers: what it asks is what the Forum answers.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { harness, ME } from "../../../../modules/forum/fixtures/harness.ts";
import { maps } from "./live.ts";
import type { Feed, PostPage } from "./queries.ts";

function world() {
  const w = harness({ projects: { prj_calls: [ME] }, threads: {} });
  const client: LiveClient = {
    async call(cap, input) {
      if (cap === "projects.list") return { projects: [{ projectId: "prj_calls", title: "Demo calls" }] };
      return w.call(cap, input as Record<string, unknown>);
    },
  };
  return createLiveProvider(client, maps, createTestClock());
}

test("posting, replying, liking and reading go to the Forum and come back in the shape the screen draws", async () => {
  const data = world();
  const { post } = (await data.act("forum.post", { body: "Question", place: "project", projectId: "prj_calls" })) as { post: { postId: string } };
  await data.act("forum.reply", { postId: post.postId, body: "Answer" });
  await data.act("forum.react", { postId: post.postId, reaction: "agree", on: true });
  const feed = (await data.get("forum.feed", { projectId: "prj_calls", limit: 30 })) as Feed;
  assert.equal(feed.posts[0]!.replies, 1);
  assert.equal(feed.posts[0]!.latest[0]!.body, "Answer");
  assert.equal(feed.posts[0]!.reactions[0]!.mine, true);
  const page = (await data.get("forum.get", { postId: post.postId })) as PostPage;
  assert.equal(page.replies[0]!.replies, 0);
  assert.deepEqual(page.replies[0]!.then, []);
  assert.deepEqual(await data.get("forum.projects", {}), [{ id: "prj_calls", title: "Demo calls" }]);
});

test("the faces row reads the agents the viewer may see, in the shape the screen draws", async () => {
  const client: LiveClient = { call: async () => ({ agents: [{ agentId: "agt_otto", name: "Otto", face: "seed", status: "working" }] }) };
  const data = createLiveProvider(client, maps, createTestClock());
  assert.deepEqual(await data.get("forum.agents", {}), [{ id: "agt_otto", name: "Otto", status: "working" }]);
});
