// Who may be offered as a forward target, and who can read a message once it lands there.
import test from "node:test";
import assert from "node:assert/strict";
import type { LiveCall, LiveClient } from "../provider/types.ts";
import { messageMaps } from "./msg-maps.ts";
import type { ForwardTarget } from "./queries.ts";

interface Scenario {
  reach?: Record<string, string>;
  threads?: Record<string, unknown>;
  channels?: Record<string, unknown>;
  failReach?: boolean;
  asked?: string[];
}

const callOf = (c: Scenario): LiveCall => async (cap, input) => {
  if (cap === "access.reach") {
    if (c.failReach) throw new Error("offline");
    const items = (input as { items: { type: string; id: string }[] }).items;
    return { items: items.map((i) => ({ ...i, level: c.reach?.[i.id] ?? "none" })) };
  }
  if (cap === "threads.get") {
    const id = (input as { threadId: string }).threadId;
    c.asked?.push("threads.get:" + id);
    const thread = c.threads?.[id];
    return thread === undefined ? {} : { thread };
  }
  if (cap === "channels.get") {
    const id = (input as { channelId: string }).channelId;
    c.asked?.push("channels.get:" + id);
    const channel = c.channels?.[id];
    return channel === undefined ? {} : { channel };
  }
  throw new Error("unexpected " + cap);
};

const clientOf = (call: LiveCall): LiveClient => ({
  call,
  session: { read: (k) => (k === "me" ? { id: "usr_me" } : null), subscribe: () => () => {} },
});

const outOf = () => {
  const out = messageMaps.get?.["room.forward_to"]?.out;
  if (!out) throw new Error("room.forward_to has no map");
  return out;
};
const ask = async (out: ReturnType<typeof outOf>, raw: unknown, call: LiveCall): Promise<ForwardTarget[]> =>
  (await out(raw, {}, undefined, call, clientOf(call))) as ForwardTarget[];

const row = (threadId: string, title: string) => ({ threadId, title });

test("forward offers only chats this person may write in and that are open, with who can read each one there", async () => {
  const asked: string[] = [];
  const call = callOf({
    asked,
    reach: {
      th_alpha: "use",
      th_view: "view",
      th_closed: "manage",
      th_child: "edit",
      th_invite: "use",
      th_pub: "use",
      th_proj: "use",
      th_noparent: "use",
    },
    threads: {
      th_alpha: {
        threadId: "th_alpha",
        kind: "chat",
        title: "Alpha",
        starter: "usr_me",
        members: [
          { kind: "person", id: "usr_me" },
          { kind: "person", id: "usr_priya" },
          { kind: "agent", id: "agt_mira" },
        ],
        agents: [{ agentId: "agt_otto" }],
        createdAt: 1,
      },
      th_closed: { threadId: "th_closed", kind: "chat", title: "Closed", members: [], agents: [], closedAt: 9, createdAt: 1 },
      th_child: {
        threadId: "th_child",
        kind: "chat",
        title: "Child",
        parentThreadId: "th_parent",
        members: [
          { kind: "person", id: "usr_me" },
          { kind: "person", id: "usr_child" },
        ],
        agents: [{ agentId: "agt_child" }],
        createdAt: 1,
      },
      th_parent: {
        threadId: "th_parent",
        kind: "chat",
        title: "Parent",
        starter: "usr_lead",
        members: [{ kind: "person", id: "usr_parent" }],
        agents: [{ agentId: "agt_sage" }],
        createdAt: 1,
      },
      th_invite: {
        threadId: "th_invite",
        kind: "chat",
        title: "Invite",
        channelId: "ch_invite",
        members: [{ kind: "person", id: "usr_me" }],
        agents: [],
        createdAt: 1,
      },
      th_pub: {
        threadId: "th_pub",
        kind: "chat",
        title: "Public",
        channelId: "ch_pub",
        members: [{ kind: "person", id: "usr_me" }],
        agents: [],
        createdAt: 1,
      },
      th_proj: {
        threadId: "th_proj",
        kind: "chat",
        title: "Project",
        projectId: "prj_1",
        reach: "project",
        members: [{ kind: "person", id: "usr_other" }],
        agents: [],
        createdAt: 1,
      },
      th_noparent: {
        threadId: "th_noparent",
        kind: "chat",
        title: "Orphan",
        parentThreadId: "th_gone",
        members: [{ kind: "person", id: "usr_me" }],
        agents: [],
        createdAt: 1,
      },
      th_view: { threadId: "th_view", kind: "chat", title: "Read only", members: [], agents: [], createdAt: 1 },
    },
    channels: {
      ch_invite: {
        channelId: "ch_invite",
        mainThreadId: "th_invite",
        name: "Invite",
        visibility: "invite",
        members: [{ kind: "person", id: "usr_sam" }],
        agents: [{ agentId: "agt_sage" }],
        archived: false,
      },
      ch_pub: {
        channelId: "ch_pub",
        mainThreadId: "th_pub",
        name: "Public",
        visibility: "public",
        members: [{ kind: "person", id: "usr_sam" }],
        agents: [],
        archived: false,
      },
    },
  });
  const sidebar = {
    chats: {
      rows: [
        row("th_alpha", "Alpha"),
        row("th_alpha", "Alpha again"),
        row("th_view", "Read only"),
        row("th_closed", "Closed"),
        row("th_missing", "Missing"),
        row("th_child", "Child"),
        row("th_invite", "Invite"),
        row("th_pub", "Public"),
        row("th_proj", "Project"),
        row("th_noparent", "Orphan"),
      ],
    },
  };
  const got = await ask(outOf(), sidebar, call);
  assert.deepEqual(
    got.map((t) => ({ id: t.id, name: t.name })),
    [
      { id: "th_alpha", name: "Alpha" },
      { id: "th_child", name: "Child" },
      { id: "th_invite", name: "Invite" },
      { id: "th_pub", name: "Public" },
      { id: "th_proj", name: "Project" },
      { id: "th_noparent", name: "Orphan" },
    ],
  );
  const byId = new Map(got.map((t) => [t.id, t]));
  assert.deepEqual(byId.get("th_alpha")?.readers, ["usr_me", "agt_mira", "agt_otto", "usr_priya"]);
  assert.equal(byId.get("th_alpha")?.open, undefined);
  assert.deepEqual(byId.get("th_child")?.readers, ["usr_me", "agt_child", "agt_sage", "usr_child", "usr_lead", "usr_parent"]);
  assert.deepEqual(byId.get("th_invite")?.readers, ["usr_me", "agt_sage", "usr_sam"]);
  assert.deepEqual({ open: byId.get("th_pub")?.open, readers: byId.get("th_pub")?.readers }, { open: "space", readers: [] });
  assert.deepEqual({ open: byId.get("th_proj")?.open, readers: byId.get("th_proj")?.readers }, { open: "project", readers: [] });
  assert.deepEqual({ open: byId.get("th_noparent")?.open, readers: byId.get("th_noparent")?.readers }, { open: "space", readers: [] });
  assert.equal(asked.includes("threads.get:th_view"), false, "a read-only chat is never asked about");
  assert.equal(asked.includes("threads.get:th_missing"), false, "a chat the person cannot reach is never asked about");
  assert.equal(asked.includes("threads.get:th_closed"), true);
  assert.equal(asked.filter((x) => x === "channels.get:ch_pub").length, 1);
});

test("a forward list that cannot check access offers nothing", async () => {
  const call = callOf({ failReach: true });
  await assert.rejects(() => ask(outOf(), { chats: { rows: [row("th_alpha", "Alpha")] } }, call), /offline/);
});
