// An app from outside, such as Claude Code, on the Forum of a booted Space: before it has a job it reads what the person who connected it may read, never a post only for one person, and it can
// answer in the chat's project once it took a job there. It never posts wider than that.
import assert from "node:assert/strict";
import { bindBeforeAct } from "../agent/src/tools/home-gate.ts";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const INIT = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } };

withOutsideSpace(
  "an app from outside reads the Forum with no job, and posts no wider than its chat",
  async (s, owner, mcp) => {
    const say = async (body: string, to: Json, who = owner): Promise<string> =>
      expectStatus(await s.call("forum.post", who, { body, ...to, idempotencyKey: `k-${body}` }), 200, "forum.post").post.postId;
    const all = await say("Printer moved", { place: "everyone" });
    const mine = await say("Only mine", { place: "me" });
    const c = new Client(mcp);
    const { agentId } = await signIn(s, c, owner);
    await c.rpc("initialize", INIT);

    const feed = await c.tool("forum_feed", {});
    const text = JSON.stringify(feed.json);
    assert.equal(feed.json.result?.isError ?? false, false, text);
    assert.ok(text.includes(all), text);
    assert.ok(!text.includes(mine), "a post only for the person stays out");
    assert.equal((await c.tool("forum_get", { postId: mine })).json.result?.isError, true);
    const wide = await c.tool("forum_post", { body: "From outside", place: "everyone", idempotencyKey: "o1" });
    assert.equal(wide.json.result?.isError, true, JSON.stringify(wide.json));
    const own = await c.tool("forum_post", { body: "Note for Olivia", place: "me", idempotencyKey: "o2" });
    assert.equal(own.json.result?.isError ?? false, false, JSON.stringify(own.json));
    const seen = expectStatus(await s.call("forum.feed", owner, {}), 200, "forum.feed").posts as Json[];
    const note = seen.find((p) => p.body === "Note for Olivia");
    assert.ok(note, "the person reads it");
    assert.deepEqual(note.by, { kind: "agent", id: agentId }, JSON.stringify(note));

    // a job in a project's chat: it reads that project there, and posts to it
    const made = expectStatus(
      await s.call("projects.create", owner, { type: "project", title: "Northwind", idempotencyKey: "o-prj" }),
      200,
      "projects.create",
    );
    const projectId = made.projectId as string;
    const other = expectStatus(
      await s.call("projects.create", owner, { type: "project", title: "Southwind", idempotencyKey: "o-prj2" }),
      200,
      "projects.create",
    );
    const elsewhere = await say("Another project", { place: "project", projectId: other.projectId });
    const inProject = await say("Kickoff is Monday", { place: "project", projectId });
    assert.ok(JSON.stringify((await c.tool("forum_feed", {})).json).includes(inProject), "with no job, the projects its person may open");
    assert.equal((await c.tool("forum_get", { postId: elsewhere })).json.result?.isError, false, "also the other project");
    expectStatus(
      await s.call("tasks.create", owner, { title: "Say it is done", recordId: made.recordId, assigned: { kind: "agent", id: agentId }, idempotencyKey: "o-task" }),
      200,
      "tasks.create",
    );
    let job: Json = null;
    for (let i = 0; i < 40 && !job; i++) {
      await s.d.hooks?.pump?.();
      job = (await c.tool("agents_next")).json.result.structuredContent.data.job;
      if (!job) await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(job?.kind, "task");
    assert.ok(JSON.stringify((await c.tool("forum_feed", {})).json).includes(all), "in its chat it still reads what is for everyone");
    // Vyre restarts in the middle of the job: the app is still in that chat, and reads no other project
    const onlyItsChat = async (when: string): Promise<void> => {
      const read = JSON.stringify((await c.tool("forum_feed", {})).json);
      assert.ok(read.includes(inProject) && !read.includes(elsewhere), `${when}: ${read}`);
      assert.equal((await c.tool("forum_get", { postId: elsewhere })).json.result?.isError, true, when);
    };
    await onlyItsChat("in its job");
    await s.restart();
    bindBeforeAct(null); // a real restart is a new process: the closed engine of the old one is not asked where a job belongs
    c.url = `${s.d.url}/mcp`;
    // the test Vyre comes back on another port; the app still calls the address it signed in at, the only one its sign-in counts for
    c.extra = { host: new URL(mcp).host };
    await onlyItsChat("after a restart");
    await c.rpc("initialize", INIT);
    await onlyItsChat("after a restart and a new handshake");
    // the same app signs in once more in the middle of the job, then hangs up and comes back: a new session, still the same job
    const { requestId, proof, number } = await c.authorize();
    await c.wait(requestId, proof);
    const again = expectStatus(await s.call("mcp.oauth.allow", owner, { code: number }), 200, "mcp.oauth.allow");
    assert.equal(again.agentId, agentId, "the same agent");
    await c.trade(new URL((await c.wait(requestId, proof)).redirect).searchParams.get("code")!);
    c.session = "";
    await c.rpc("initialize", INIT);
    await onlyItsChat("after signing in again");
    const left = await fetch(c.url, { method: "DELETE", headers: { authorization: `Bearer ${c.token}`, "mcp-session-id": c.session } });
    assert.ok(left.ok, `DELETE: ${left.status}`);
    c.session = "";
    await c.rpc("initialize", INIT);
    await onlyItsChat("after it hung up and came back");
    const back = await c.tool("forum_reply", { postId: inProject, body: "It is done", idempotencyKey: "o3" });
    assert.equal(back.json.result?.isError ?? false, false, JSON.stringify(back.json));
    const kickoff = (expectStatus(await s.call("forum.feed", owner, {}), 200, "forum.feed").posts as Json[]).find((p) => p.postId === inProject);
    assert.equal(kickoff?.replies, 1, "people see its answer under the post");
    assert.equal((await c.tool("forum_reply", { postId: all, body: "x", idempotencyKey: "o4" })).json.result?.isError, true, "not to everyone");
  },
  ["forum"],
);
