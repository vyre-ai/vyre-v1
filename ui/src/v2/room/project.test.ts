// A project's window on the live mapping and a fake call: the main chat, its own threads and nobody else's, threads under their message, and who leads.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;
const thread = (threadId: string, title: string, more: Record<string, unknown> = {}) => ({
  threadId,
  kind: "chat",
  title,
  agents: [{ agentId: "agt_mira", mode: "lead" }],
  members: [],
  createdAt: NOW - 60_000,
  listed: true,
  planMode: false,
  projectId: "prj_web",
  ...more,
});

async function boot(opts: { id?: string; width?: number; folder?: boolean } = {}) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const opened: unknown[] = [];
  const answers: Record<string, (i: Record<string, unknown>) => unknown> = {
    "goals.get": (i) =>
      i["goalId"] === "goal_web"
        ? { goal: { id: "goal_web", projectId: "prj_web", leadAgentId: "agt_mira" } }
        : Promise.reject(new Error("no goal")),
    "projects.get": (i) =>
      i["projectId"] === "prj_web"
        ? {
            project: {
              projectId: "prj_web",
              title: "New site",
              channelId: "chn_web",
              ...(opts.folder === false ? {} : { folderId: "fld_web" }),
            },
          }
        : Promise.reject(new Error("no project")),
    "channels.get": () => ({
      channel: { channelId: "chn_web", mainThreadId: "th_main", agents: [{ agentId: "agt_mira", mode: "lead" }] },
    }),
    "projects.members.list": () => ({
      members: [
        { principal: "agt_mira", kind: "agent", role: "lead" },
        { principal: "agt_otto", kind: "agent", role: "member" },
        { principal: "usr_me", kind: "person", role: "member" },
      ],
    }),
    "files.list": () => ({ files: [], total: 5 }),
    "threads.list_with_state": () => ({
      threads: [
        thread("th_copy", "Home page copy", {
          line: "Otto is reading the price strip",
          lineKind: "running",
          working: true,
          parentThreadId: "th_main",
          parentMessageId: "m1",
        }),
        thread("th_form", "Contact form", { line: "Waiting for your OK", lineKind: "asked" }),
        thread("th_old", "Old pages", { closedAt: NOW - 1000 }),
      ],
      total: 3,
    }),
    "threads.list": () => ({ threads: [thread("th_other", "Somebody else's project", { projectId: "prj_other" })] }),
    "chat.messages.list": (i) => ({
      messages:
        i["threadId"] !== "th_copy"
          ? [
              {
                messageId: "m1",
                threadSeq: 1,
                author: { kind: "agent", id: "agt_mira" },
                kind: "agent",
                body: "Two threads.",
                blocks: [],
                createdAt: NOW - 500,
              },
            ]
          : [],
      hasMore: false,
    }),
    "threads.add_agent": () => ({}),
    "threads.continue_from": () => ({ thread: { threadId: "th_copy" } }),
    "threads.mark_read": () => ({ unread: 0 }),
  };
  const client: LiveClient = {
    session: {
      read: (k) =>
        k === "me"
          ? { id: "usr_me", name: "Jordan" }
          : k === "principals"
            ? [
                { id: "agt_mira", name: "Mira", kind: "agent" },
                { id: "agt_otto", name: "Otto", kind: "agent" },
              ]
            : {},
      subscribe: () => () => {},
    },
    call: (cap, input) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      const a = answers[cap];
      return a ? Promise.resolve(a(input as Record<string, unknown>)) : Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = {
    view: "room",
    id: opts.id ?? "goal_web",
    theme: "light",
    data: createLiveProvider(client, maps, clock),
    now: clock.now,
    later: clock.later,
    onAction: () => {},
    onOpen: (t) => opened.push(t),
  };
  const room = createRoom(ctx, () => {});
  room.setWidth(opts.width ?? 1200);
  await room.ready;
  return { room, calls, opened, text: () => textOf(room.tree()) };
}

test("a project opens on its main chat, with its threads, its files and who is at work", async () => {
  const { room, text } = await boot();
  assert.equal(room.state.view?.thread.id, "th_main");
  assert.deepEqual(
    room.state.threads.map((t) => [t.name, t.status]),
    [
      ["Main chat", "active"],
      ["Home page copy", "active"],
      ["Contact form", "needs"],
      ["Old pages", "done"],
    ],
  );
  const t = text();
  for (const s of [
    "Main chat",
    "Threads",
    "Contact form",
    "Waiting for your OK",
    "Done",
    "Files",
    "5",
    "Automations",
    "Message the team",
    "Otto is reading the price strip.",
  ])
    assert.ok(t.includes(s) || room.hint() === s, s);
  assert.equal(t.split("Home page copy").length - 1, 2, "once in the list, once under the message that started it");
});

test("a window that is no project never shows another project's chats", async () => {
  const { room, text } = await boot({ id: "goal_lonely" });
  assert.deepEqual(room.state.threads, []);
  assert.doesNotMatch(text(), /Somebody else/);
});

test("Continue in a new thread, in a project, makes one of the project's threads and opens it", async () => {
  const { room, calls } = await boot();
  await room.act("msgmenu", { id: "m1" });
  assert.match(JSON.stringify(room.tree()), /"continue"/);
  await room.act("continue", { id: "m1" });
  const made = calls.filter((c) => c.cap === "threads.continue_from");
  assert.equal(made.length, 1);
  assert.equal(made[0]?.input["threadId"], "th_main");
  assert.equal(made[0]?.input["messageId"], "m1");
  assert.equal(
    calls.some((c) => c.cap === "chat.fork"),
    false,
    "a fork would leave the project",
  );
  assert.equal(room.state.view?.thread.id, "th_copy");
});

test("the head names the project, never the word Project", async () => {
  const { room } = await boot();
  assert.equal(room.state.head?.project.name, "New site");
  await room.act("thread", { id: "th_form" });
  assert.equal(room.state.head?.project.name, "New site");
});

test("picking who leads in the main chat makes that agent the one lead of the main chat", async () => {
  const { room, calls } = await boot();
  await room.act("pop", { kind: "lead" });
  await room.act("choose", { kind: "lead", id: "agt_otto" });
  const c = calls.find((x) => x.cap === "threads.add_agent");
  assert.deepEqual(c?.input, { threadId: "th_main", agentId: "agt_otto", mode: "lead" });
  assert.equal(
    calls.some((x) => x.cap === "channels.agents.add"),
    false,
    "that call leaves the old lead in place",
  );
  assert.equal(room.state.composer?.lead, "agt_otto");
});

test("narrow, the list is gone and the head names the chat; Files opens the project's files", async () => {
  const { room, text, opened } = await boot({ width: 700 });
  assert.doesNotMatch(text(), /Automations/);
  assert.match(text(), /Main chat/);
  room.setWidth(1200);
  assert.match(text(), /Automations/);
  await room.act("files");
  assert.deepEqual(
    opened,
    [{ kind: "files", id: "fld_web" }],
    "the folder's own number: Files can not open a project's or a goal's",
  );
});

test("a project whose folder is not known opens Files at the front, never at a number Files can not read", async () => {
  const { room, opened } = await boot({ folder: false });
  await room.act("files");
  assert.deepEqual(opened, [{ kind: "files" }]);
});
