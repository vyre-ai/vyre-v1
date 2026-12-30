// A chat a person brought becomes a project with goals. It is theirs alone: nobody can be invited where it lives, and a member and an admin cannot open or search any of it even if the Space holds them later.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadConfig } from "../host/src/daemon/config.ts";
import { boot, ok as okOf, seededDir } from "./support/eco-live.ts";
import { api, joinAs, passwordSignIn } from "./support/vault-matrix.ts";

const WORDS = /Heron|Plover|Curlew|Sandpiper|Dunlin/;
const noModel = () => Promise.reject(new Error("no model runs here"));

test("a brought chat made into a project: drafts, its history, and closed to a member and an admin", async () => {
  const dir = seededDir();
  const personal = { config: loadConfig(["--data-dir", dir, "--port", "0", "--space-kind", "personal"], {}, "1.2.3") };
  let d = await boot(dir, noModel, personal);
  try {
    const { sessions } = await okOf(d, "sessions.import", {
      provider: "codex",
      sourceKey: "codex:heron",
      consent: { previewedAt: 1, confirmedAt: 2 },
      idempotencyKey: "heron-import",
      sessions: [{ sourceSessionId: "heron", title: "Heron pay", startedAt: 1, messages: [{ sourceMessageId: "m1", role: "user", text: "What does the Dunlin earn", at: 1 }, { sourceMessageId: "m2", role: "assistant", text: "The Dunlin earns nothing.", at: 2 }] }],
    });
    const conversationId = sessions[0].conversationId as string;
    const { agent } = await okOf(d, "agents.create", { name: "Carrier", idempotencyKey: "heron-agent" });
    // the person goes on in the chat first, then presses: the live chat goes with it, with the agent that is in it
    const { agent: talker } = await okOf(d, "agents.create", { name: "Talker", idempotencyKey: "heron-talker" });
    const { threadId } = await okOf(d, "sessions.continue", { conversationId, agentId: talker.agentId, destinationScope: "personal", destinationSpaceId: "spc_core", idempotencyKey: "heron-go-on" });
    const list = {
      conversationId,
      agentId: agent.agentId,
      name: "Heron pay",
      goals: [{ title: "Plover is paid", done: "Plover has the money" }, { title: "Sandpiper signs", done: "" }],
      tasks: ["Call the Curlew"],
      files: ["notes/pay.md"],
    };
    const made = await okOf(d, "sessions.make_project", { ...list, idempotencyKey: "press-1" });
    assert.equal(made.goalIds.length, 2);
    const again = await okOf(d, "sessions.make_project", { ...list, idempotencyKey: "press-2" });
    assert.deepEqual(again, made, "a second press finds the same project and goals");

    const { thread } = await okOf(d, "threads.get", { threadId });
    assert.equal(thread.folderId, (await okOf(d, "projects.get", { projectId: made.projectId })).project.folderId, "the chat they go on in is inside the project");
    const lead = await okOf(d, "goals.get", { goalId: made.goalIds[0] });
    assert.match(JSON.stringify(lead), new RegExp(talker.agentId), "the agent already in the chat leads, not another");

    const mine = await okOf(d, "sessions.get", { conversationId });
    assert.equal(mine.session.destination?.projectId ?? mine.session.projectId, made.projectId, "the old chat is filed in the project");
    const { goals } = await okOf(d, "goals.list", { scope: "project", projectId: made.projectId });
    assert.equal(goals.length, 2);
    assert.ok(goals.every((g: { state: string }) => g.state === "Draft"), `nothing starts by itself: ${goals.map((g: { state: string }) => g.state)}`);

    // the folder exception reaches only an "Only me" record: tying the folder to an open one is sharing, and refused
    const open = await okOf(d, "projects.create", { type: "project", title: "Open one", idempotencyKey: "heron-open" });
    const { project } = await okOf(d, "projects.get", { projectId: made.projectId });
    const widened = await api(d, d.token, "access.audience_set", { resource: { type: "folder", id: project.folderId }, follows: open.recordId, idempotencyKey: "heron-widen" });
    assert.equal(widened.code, "permission.needs_team", JSON.stringify(widened.data));

    // nobody can be invited into a Personal Space
    const invite = await api(d, d.token, "members.invites.create", { role: "role_admin", idempotencyKey: "heron-invite" });
    assert.equal(invite.code, "permission.needs_team", JSON.stringify(invite.data));

    // and if the Space ever held other people, a member and an admin, it is still closed to them
    await d.stop();
    d = await boot(dir, noModel);
    const owner = d.token;
    const member = await joinAs(d, owner, "mia", "Member", undefined, false);
    const admin = await joinAs(d, owner, "adam", "Admin", undefined, false);
    await passwordSignIn(d, member, "desktop");
    await passwordSignIn(d, admin, "desktop");

    const probes: [string, Record<string, unknown>][] = [
      ["projects.list", {}],
      ["projects.get", { projectId: made.projectId }],
      ["records.get", { type: "project", recordId: made.recordId }],
      ["records.query", { type: "project" }],
      ["records.search", { type: "project", q: "Heron" }],
      ["records.query", { type: "goal" }],
      ["records.search", { type: "goal", q: "Plover" }],
      ["goals.list", { scope: "all" }],
      ["goals.list", { scope: "project", projectId: made.projectId }],
      ...made.goalIds.map((goalId: string): [string, Record<string, unknown>] => ["goals.get", { goalId }]),
      ["tasks.list", { scope: "all" }],
      ["sessions.get", { conversationId }],
      ["sessions.list", {}],
      ["threads.list_with_state", { projectId: made.projectId, state: "all" }],
      ["threads.get", { threadId }],
      ["chat.messages.list", { threadId }],
      ["chat.search", { q: "Dunlin" }],
      ["agents.delete_preview", { agentId: talker.agentId }],
      ["threads.list_with_state", { state: "all" }],
      ["search.query", { q: "Heron" }],
      ["search.query", { q: "Plover" }],
      ["search.query", { q: "Curlew" }],
      ["search.query", { q: "Dunlin" }],
    ];
    const seen: string[] = [];
    for (const [cap, input] of probes) {
      // the owner is the control: a probe nobody can read would prove nothing
      const own = await api(d, owner, cap, input);
      if (own.status === 200 && WORDS.test(JSON.stringify(own.data))) seen.push(cap);
      for (const who of [member, admin]) {
        assert.ok(who.tokens.desktop, "the person is signed in");
        const got = await api(d, who.tokens.desktop, cap, input);
        assert.doesNotMatch(JSON.stringify(got.data ?? ""), WORDS, `${who.username} read it through ${cap} ${JSON.stringify(input)}`);
      }
    }
    for (const cap of ["agents.delete_preview", "threads.get", "chat.messages.list", "projects.list", "projects.get", "goals.list", "goals.get", "search.query"]) assert.ok(seen.includes(cap), `the owner reads it through ${cap} (read through: ${seen.join(", ")})`);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
