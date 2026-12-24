// An invite-only channel is for the people in it. Noah (a plain member of the Space, not in the channel) must not read it, write in it, react or pin in it, open threads under it, see it in a list or a
// search, add people or agents to it, or connect an outside agent: every one answers as if the channel were not there. A public channel stays open to the Space, and once Olivia adds Noah he is in.
import test from "node:test";
import assert from "node:assert/strict";
import { bootFlowSpace, expectStatus } from "./02-space.ts";

const LIVE = ["agents", "access", "devices", "chat", "engine", "files", "vault", "tasks", "runs", "memory"];

test("invite-only channel: a member of the Space who is not in it can do nothing with it; a public channel is open; adding him opens it", async () => {
  const s = await bootFlowSpace(LIVE);
  try {
    const olivia = s.d.token;
    const noah = s.signedIn("usr_noah");
    const secret = expectStatus(
      await s.call("channels.create", olivia, { idempotencyKey: "ca-secret", name: "secret", visibility: "invite" }),
      200,
      "channels.create",
    ).channel as { channelId: string; mainThreadId: string };
    const open = expectStatus(
      await s.call("channels.create", olivia, { idempotencyKey: "ca-open", name: "open", visibility: "public" }),
      200,
      "channels.create open",
    ).channel as { channelId: string; mainThreadId: string };
    const said = expectStatus(
      await s.call("chat.post", olivia, {
        idempotencyKey: "ca-m",
        threadId: secret.mainThreadId,
        body: "hush hush plan",
      }),
      200,
      "chat.post",
    ).message.messageId as string;
    const agent = expectStatus(
      await s.call("agents.create", olivia, { idempotencyKey: "ca-agent", name: "Keeper", role: "Keeps" }),
      200,
      "agents.create",
    ).agent.agentId as string;
    const T = secret.mainThreadId;

    const refused = async (label: string, cap: string, body: Record<string, unknown>): Promise<void> => {
      const r = await s.call(cap, noah, body);
      assert.ok(
        r.status >= 400 && r.status < 500,
        `${label}: expected a refusal, got ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`,
      );
    };
    // reads
    await refused("channels.get", "channels.get", { channelId: secret.channelId });
    await refused("threads.get", "threads.get", { threadId: T });
    await refused("messages.list", "chat.messages.list", { threadId: T });
    await refused("message.get", "chat.message.get", { threadId: T, messageId: said });
    await refused("transcript.read", "chat.transcript.read", { threadId: T });
    await refused("transcript.summary", "chat.transcript.summary", { threadId: T });
    // writes
    await refused("post", "chat.post", { idempotencyKey: "n-post", threadId: T, body: "let me in" });
    await refused("react", "chat.react", { idempotencyKey: "n-react", threadId: T, messageId: said, emoji: "👍" });
    await refused("pin", "chat.pin", { threadId: T, messageId: said });
    await refused("thread under a message", "chat.thread", { idempotencyKey: "n-thr", threadId: T, messageId: said });
    await refused("mark_read", "threads.mark_read", { threadId: T });
    // people and agents
    await refused("members.add", "threads.members.add", { threadId: T, personId: "usr_noah" });
    await refused("add_agent", "threads.add_agent", { threadId: T, agentId: agent });
    await refused("channels.update", "channels.update", { channelId: secret.channelId, visibility: "public" });
    await refused("join", "channels.join", { channelId: secret.channelId });
    // lists and search
    const names = (body: any): string[] => ((body.data?.channels ?? []) as Array<{ name: string }>).map((c) => c.name);
    // #vyre is every Space's own public channel (owner, 3 Nov), so he sees it and "open"; never "secret"
    assert.deepEqual(
      names((await s.call("channels.list", noah, {})).body).sort(),
      ["open", "vyre"],
      "the list shows only the channels he may see",
    );
    const threads = ((await s.call("threads.list", noah, {})).body.data?.threads ?? []) as Array<{ threadId: string }>;
    assert.ok(!threads.some((x) => x.threadId === T), "the channel is not among his threads");
    const hits = (await s.call("chat.search", noah, { q: "hush" })).body.data?.hits as unknown[] | undefined;
    assert.equal((hits ?? []).length, 0, "search finds nothing in it");
    // nothing he tried left a mark
    const after = expectStatus(await s.call("chat.messages.list", olivia, { threadId: T }), 200, "list as owner")
      .messages as Array<{ body: string }>;
    assert.deepEqual(
      after.map((m) => m.body),
      ["hush hush plan"],
    );

    // a public channel is open to the Space
    expectStatus(
      await s.call("chat.post", noah, { idempotencyKey: "n-open", threadId: open.mainThreadId, body: "hello all" }),
      200,
      "post in the public channel",
    );

    // once he is added, he is in
    expectStatus(
      await s.call("threads.members.add", olivia, { threadId: T, personId: "usr_noah" }),
      200,
      "members.add by owner",
    );
    expectStatus(await s.call("chat.messages.list", noah, { threadId: T }), 200, "list as member");
    expectStatus(
      await s.call("chat.post", noah, { idempotencyKey: "n-in", threadId: T, body: "thanks" }),
      200,
      "post as member",
    );
    assert.ok(names((await s.call("channels.list", noah, {})).body).includes("secret"), "and the list shows it");
  } finally {
    await s.stop();
  }
});

test("a closed channel is not there for an admin outside it; the owner of the company sees that it exists, reads nothing in it, and lets themselves in", async () => {
  const s = await bootFlowSpace(LIVE);
  try {
    const olivia = s.d.token; // the owner of the company, not in the channel
    const adam = s.signedIn("usr_adam"); // an admin, who makes the channel
    const other = s.signedIn("usr_mia"); // not in the channel
    const noah = s.signedIn("usr_noah"); // a member, not in the channel
    const secret = expectStatus(
      await s.call("channels.create", adam, { idempotencyKey: "ag-secret", name: "secret", visibility: "invite" }),
      200,
      "channels.create",
    ).channel as { channelId: string; mainThreadId: string };
    const T = secret.mainThreadId;
    expectStatus(await s.call("chat.post", adam, { idempotencyKey: "ag-m", threadId: T, body: "hush hush plan" }), 200, "chat.post");
    const names = (r: { body: any }): string[] =>
      ((r.body.data?.channels ?? []) as Array<{ name: string }>).map((c) => c.name);

    // the sidebar hides it from the owner; Console lists it for them, restricted
    assert.deepEqual(names(await s.call("channels.list", olivia, {})), ["vyre"]);
    const gov = (await s.call("channels.list", olivia, { governance: true })).body.data.channels as Array<{
      name: string;
      restricted?: boolean;
      unread: number;
    }>;
    assert.deepEqual(
      gov.map((c) => [c.name, c.restricted, c.unread]),
      [
        ["vyre", undefined, 0],
        ["secret", true, 0],
      ],
    );
    assert.deepEqual(names(await s.call("channels.list", noah, { governance: true })), ["vyre"]);

    // from outside: the owner reads and changes nothing
    for (const [cap, body] of [
      ["chat.messages.list", { threadId: T }],
      ["threads.get", { threadId: T }],
      ["chat.post", { idempotencyKey: "ag-post", threadId: T, body: "hi" }],
      ["channels.archive", { channelId: secret.channelId }],
      ["threads.members.add", { threadId: T, personId: "usr_sana" }],
    ] as const) {
      const r = await s.call(cap, olivia, body);
      assert.ok(r.status >= 400 && r.status < 500, cap + ": refused to the owner from outside, got " + r.status);
    }
    // the owner lets themselves in, and then manages it
    expectStatus(await s.call("threads.members.add", olivia, { threadId: T, personId: "usr_olivia" }), 200, "owner lets themselves in");
    expectStatus(await s.call("chat.messages.list", olivia, { threadId: T }), 200, "list as member");
    expectStatus(await s.call("channels.archive", olivia, { channelId: secret.channelId }), 200, "archive once in");
    expectStatus(await s.call("channels.unarchive", olivia, { channelId: secret.channelId }), 200, "unarchive once in");

    // an admin outside a closed channel finds nothing: not in Console, not by its id, nothing to change
    const theirs = expectStatus(
      await s.call("channels.create", olivia, { idempotencyKey: "ag-owners", name: "owners", visibility: "invite" }),
      200,
      "channels.create",
    ).channel as { channelId: string; mainThreadId: string };
    assert.ok(!names(await s.call("channels.list", adam, { governance: true })).includes("owners"));
    for (const [cap, body] of [
      ["channels.get", { channelId: theirs.channelId }],
      ["channels.archive", { channelId: theirs.channelId }],
      ["threads.members.add", { threadId: theirs.mainThreadId, personId: "usr_sana" }],
    ] as const) {
      const r = await s.call(cap, adam, body);
      assert.equal(r.status, 404, cap + ": " + JSON.stringify(r.body).slice(0, 300));
    }
    // a chat that is not theirs to change answers the same way, to an admin and to a member
    const started = await s.call("chat.start", noah, { kind: "chat", agentIds: [], personId: "usr_mia", idempotencyKey: "ag-own" });
    const own = expectStatus(started, 200, "chat.start").thread as { threadId: string };
    for (const [who, threadId] of [[adam, own.threadId], [other, theirs.mainThreadId]] as const) {
      const r = await s.call("threads.members.add", who, { threadId, personId: "usr_sana" });
      assert.equal(r.status, 404, "not theirs to change: " + JSON.stringify(r.body).slice(0, 300));
    }
  } finally {
    await s.stop();
  }
});
