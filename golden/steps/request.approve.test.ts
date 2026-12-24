// P-GF_03b: a member's access.request opens a task whose actions the tasks module accepts (an unblock task offers resolved and cannot), the owner approves through access.requests.approve,
// which creates the grant and closes the card. Booted daemon, real device tokens through the gateway (rule 27). The same boot also creates a folder (folders.create declares all it emits).
import test from "node:test";
import assert from "node:assert/strict";
import { bootFlowSpace, expectStatus, short } from "./02-space.ts";

test("a member's access.request opens a card the owner approves, which creates the grant", async () => {
  const s = await bootFlowSpace(["access", "members", "files", "devices", "spaces", "tasks"]);
  try {
    const owner = s.signedIn("usr_olivia", "dev_olivia1");
    const noah = s.signedIn("usr_noah", "dev_noah0001");
    const made = expectStatus(
      await s.call("channels.create", owner, {
        idempotencyKey: "approve-channel",
        name: "intake",
        visibility: "invite",
      }),
      200,
      "channels.create",
    ).channel as { channelId: string; mainThreadId: string };
    const said = { threadId: made.mainThreadId, body: "I am in", idempotencyKey: "approve-post" };
    assert.equal((await s.call("chat.post", noah, said)).status, 404, "before the yes, Noah is not in the channel");
    const asked = expectStatus(
      await s.call("access.request", noah, {
        idempotencyKey: "approve-ask",
        resource: { type: "channel", id: made.channelId },
        level: "view",
        note: "I need the intake channel",
      }),
      200,
      "access.request",
    );
    assert.equal(asked.request.state, "waiting", short(asked));
    assert.ok(String(asked.request.taskId).startsWith("tsk_"), `a card was opened: ${short(asked)}`);

    const waiting = expectStatus(await s.call("access.requests.list", owner, {}), 200, "access.requests.list")
      .requests as { id: string; state: string }[];
    assert.ok(
      waiting.some((r) => r.id === asked.request.id && r.state === "waiting"),
      `the owner sees the request: ${short(waiting)}`,
    );
    const approved = expectStatus(
      await s.call("access.requests.approve", owner, { requestId: asked.request.id, level: "view" }),
      200,
      "access.requests.approve",
    );
    assert.equal(approved.grant.resource.id, made.channelId, short(approved));
    assert.deepEqual(approved.grant.subject, { kind: "person", id: "usr_noah" });
    const mine = expectStatus(
      await s.call("access.requests.list", noah, { mine: true }),
      200,
      "access.requests.list mine",
    ).requests as { id: string; state: string }[];
    assert.equal(mine.find((r) => r.id === asked.request.id)?.state, "granted", short(mine));
    const check = expectStatus(
      await s.call("access.check", owner, {
        principal: { kind: "person", id: "usr_noah" },
        action: { level: "view" },
        resource: { type: "channel", id: made.channelId },
      }),
      200,
      "access.check",
    );
    assert.equal(check.decision.effect, "allow", short(check));

    // the yes is worth something: Noah opens the channel and writes in it
    const opened = expectStatus(await s.call("channels.get", noah, { channelId: made.channelId }), 200, "channels.get");
    assert.ok(
      opened.channel.members.some((m: { id: string }) => m.id === "usr_noah"),
      `Noah is in the channel: ${short(opened)}`,
    );
    expectStatus(await s.call("chat.post", noah, said), 200, "chat.post after the yes");

    const stranger = await s.call("access.requests.approve", noah, { requestId: asked.request.id });
    assert.ok(stranger.status >= 400, `the requester cannot decide their own request: ${stranger.status}`);
    const folder = await s.call("folders.create", owner, {
      idempotencyKey: "approve-folder",
      type: "channel",
      name: "Clients",
      scope: "space",
    });
    assert.equal(folder.status, 200, `folders.create answers 200: ${short(folder.body?.error ?? folder.body)}`);
  } finally {
    await s.stop();
  }
});

test("an approved request for a private chat puts the person in it, reading from then on", async () => {
  const s = await bootFlowSpace([]);
  try {
    const owner = s.signedIn("usr_olivia", "dev_olivia1");
    const noah = s.signedIn("usr_noah", "dev_noah0001");
    const chat = expectStatus(
      await s.call("chat.start", owner, {
        idempotencyKey: "approve-chat",
        kind: "chat",
        agentIds: [],
        personId: "usr_tess",
      }),
      200,
      "chat.start",
    ).thread.threadId as string;
    const post = async (body: string) =>
      expectStatus(
        await s.call("chat.post", owner, { threadId: chat, body, idempotencyKey: `approve-${body}` }),
        200,
        "chat.post",
      );
    await post("before");
    const { request } = expectStatus(
      await s.call("access.request", noah, {
        idempotencyKey: "approve-chat-ask",
        resource: { type: "thread", id: chat },
        level: "view",
      }),
      200,
      "access.request",
    );
    assert.equal((await s.call("threads.get", noah, { threadId: chat })).status, 404, "asking opens nothing");
    expectStatus(
      await s.call("access.requests.approve", owner, { requestId: request.id }),
      200,
      "access.requests.approve",
    );
    await post("after");
    const read = expectStatus(await s.call("chat.messages.list", noah, { threadId: chat }), 200, "chat.messages.list");
    assert.deepEqual(
      read.messages.map((m: { body: string }) => m.body),
      ["after"],
      "what was said before stays with the people who were there",
    );
  } finally {
    await s.stop();
  }
});

test("a yes lets somebody into a chat only from a person who is in it, whichever way the chat is named", async () => {
  const s = await bootFlowSpace([]);
  try {
    const owner = s.signedIn("usr_olivia", "dev_olivia1");
    const adam = s.signedIn("usr_adam", "dev_adam0001");
    const noah = s.signedIn("usr_noah", "dev_noah0001");
    const { channelId, mainThreadId } = expectStatus(
      await s.call("channels.create", owner, { idempotencyKey: "in-channel", name: "closed", visibility: "invite" }),
      200,
      "channels.create",
    ).channel as { channelId: string; mainThreadId: string };
    expectStatus(await s.call("channels.members.add", owner, { channelId, personIds: ["usr_noah"] }), 200, "add");
    expectStatus(await s.call("channels.members.remove", owner, { channelId, personId: "usr_noah" }), 200, "remove");
    const reads = async (who: string) => (await s.call("chat.messages.list", who, { threadId: mainThreadId })).status;
    assert.equal(await reads(adam), 404, "Adam runs the company and is not in this channel");
    const ask = async (type: string, id: string) =>
      expectStatus(
        await s.call("access.request", noah, { idempotencyKey: `in-${type}`, resource: { type, id }, level: "view" }),
        200,
        "access.request",
      ).request.id as string;
    const byChat = await ask("thread", mainThreadId);
    for (const requestId of [byChat, await ask("channel", channelId)]) {
      const yes = await s.call("access.requests.approve", adam, { requestId });
      assert.ok(yes.status >= 400, `Adam could not add Noah by hand either: ${short(yes.body)}`);
      assert.equal(await reads(noah), 404, "Noah stays out");
    }
    expectStatus(await s.call("access.requests.approve", owner, { requestId: byChat }), 200, "a yes from inside");
    assert.equal(await reads(noah), 200, "Olivia is in the channel, so her yes counts");
  } finally {
    await s.stop();
  }
});

test("a yes for somebody who has left the company is refused", async () => {
  const s = await bootFlowSpace([]);
  try {
    const owner = s.signedIn("usr_olivia", "dev_olivia1");
    const sana = s.signedIn("usr_sana", "dev_sana0001");
    const { channelId } = expectStatus(
      await s.call("channels.create", owner, { idempotencyKey: "left-channel", name: "left", visibility: "invite" }),
      200,
      "channels.create",
    ).channel as { channelId: string };
    const { request } = expectStatus(
      await s.call("access.request", sana, {
        idempotencyKey: "left-ask",
        resource: { type: "channel", id: channelId },
        level: "view",
      }),
      200,
      "access.request",
    );
    expectStatus(
      await s.call("members.remove", owner, { personId: "usr_sana", plan: [], idempotencyKey: "left-remove" }),
      200,
      "members.remove",
    );
    const yes = await s.call("access.requests.approve", owner, { requestId: request.id });
    assert.equal(yes.status, 422, short(yes.body));
    const { channel } = expectStatus(await s.call("channels.get", owner, { channelId }), 200, "channels.get");
    assert.ok(!channel.members.some((m: { id: string }) => m.id === "usr_sana"), `Sana is not on the list: ${short(channel)}`);
  } finally {
    await s.stop();
  }
});

test("a yes for a channel needs Manage at the moment it is said, not only when the card was made", async () => {
  const s = await bootFlowSpace([]);
  try {
    const owner = s.signedIn("usr_olivia", "dev_olivia1");
    const adam = s.signedIn("usr_adam", "dev_adam0001");
    const sana = s.signedIn("usr_sana", "dev_sana0001");
    const { channelId, mainThreadId } = expectStatus(
      await s.call("channels.create", owner, { idempotencyKey: "was-channel", name: "was", visibility: "invite" }),
      200,
      "channels.create",
    ).channel as { channelId: string; mainThreadId: string };
    expectStatus(await s.call("channels.members.add", owner, { channelId, personIds: ["usr_adam"] }), 200, "add");
    const asked: string[] = [];
    for (const resource of [
      { type: "channel", id: channelId },
      { type: "thread", id: mainThreadId },
    ])
      asked.push(
        expectStatus(
          await s.call("access.request", sana, { idempotencyKey: `was-${resource.type}`, resource, level: "view" }),
          200,
          "access.request",
        ).request.id as string,
      );
    const { roles } = expectStatus(await s.call("access.roles.list", owner, {}), 200, "access.roles.list");
    const admin = roles.find((r: { name: string }) => r.name === "Admin");
    expectStatus(
      await s.call("access.roles.unassign", owner, { subject: { kind: "person", id: "usr_adam" }, roleId: admin.id }),
      200,
      "access.roles.unassign",
    );
    const member = roles.find((r: { name: string }) => r.name === "Member");
    expectStatus(
      await s.call("access.roles.assign", owner, { subject: { kind: "person", id: "usr_adam" }, roleId: member.id }),
      200,
      "access.roles.assign",
    );
    for (const resource of [
      { type: "channel", id: channelId },
      { type: "thread", id: mainThreadId },
    ])
      expectStatus(
        await s.call("access.share", owner, {
          resource,
          subject: { kind: "person", id: "usr_adam" },
          level: "view",
          idempotencyKey: `was-view-${resource.type}`,
        }),
        200,
        "access.share",
      );
    const byHand = await s.call("channels.members.add", adam, { channelId, personIds: ["usr_sana"] });
    assert.ok(byHand.status >= 400, `Adam manages nothing any more: ${short(byHand.body)}`);
    for (const requestId of asked) {
      const yes = await s.call("access.requests.approve", adam, { requestId });
      assert.ok(yes.status >= 400, short(yes.body));
    }
    const { channel } = expectStatus(await s.call("channels.get", owner, { channelId }), 200, "channels.get");
    assert.ok(!channel.members.some((m: { id: string }) => m.id === "usr_sana"), short(channel));
  } finally {
    await s.stop();
  }
});
