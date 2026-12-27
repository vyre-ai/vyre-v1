// The chats that came over from another tool, on the page of the project they were filed in.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";
import { acts } from "./test-boot.ts";

const NOW = 1797498000000;
const DAY = 86_400_000;
type In = Record<string, unknown>;
const thread = (threadId: string, title: string) => ({ threadId, kind: "chat", title, agents: [{ agentId: "agt_mira", mode: "lead" }], members: [], createdAt: NOW - 60_000, listed: true, planMode: false, projectId: "prj_web" });
const oven = { conversationId: "isc_oven", title: "Oven timer", startedAt: NOW - 9 * DAY };
const menu = { conversationId: "isc_menu", title: "Autumn menu", startedAt: NOW - 2 * DAY };

async function boot(o: { width?: number; old?: (i: In) => unknown; agents?: unknown[]; more?: (i: In) => unknown } = {}) {
  const calls: { cap: string; input: In }[] = [];
  let continued = false;
  const answers: Record<string, (i: In) => unknown> = {
    "projects.get": () => ({ project: { projectId: "prj_web", title: "New site", channelId: "chn_web" } }),
    "channels.get": () => ({ channel: { channelId: "chn_web", mainThreadId: "th_main", agents: [{ agentId: "agt_mira", mode: "lead" }] } }),
    "projects.members.list": () => ({ members: [] }),
    "threads.list_with_state": () => ({ threads: continued ? [thread("th_new", "Oven timer")] : [], total: 0 }),
    "chat.messages.list": () => ({ messages: [], hasMore: false }),
    "agents.list": () => ({ agents: o.agents ?? [{ agentId: "agt_sage", name: "Sage", kind: "assistant" }] }),
    "sessions.list": o.old ?? (() => ({ sessions: [oven, menu].filter((c) => !continued || c !== oven) })),
    "sessions.continue": o.more ?? (() => ((continued = true), { threadId: "th_new", linkedFrom: "isc_oven" })),
    "threads.mark_read": () => ({ unread: 0 }),
  };
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "agt_mira", name: "Mira", kind: "agent" }] : k === "space" ? { id: "spc_me", name: "Mine" } : {}), subscribe: () => () => {} },
    call: async (cap, input) => {
      calls.push({ cap, input: input as In });
      const a = answers[cap];
      if (!a) throw new Error("unexpected " + cap);
      return a(input as In);
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "prj_web", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  room.setWidth(o.width ?? 1200);
  await room.ready;
  await new Promise((r) => setImmediate(r));
  return { room, calls, text: () => textOf(room.tree()), fold: () => acts(room, "came-over").map(textOf), rows: () => acts(room, "go-on").map(textOf) };
}

test("a project says how many chats came over, folded, and shows them newest first at a press", async () => {
  const { room, calls, fold, rows } = await boot();
  assert.deepEqual(calls.find((c) => c.cap === "sessions.list")?.input["projectId"], "prj_web");
  assert.deepEqual(fold(), ["Imported2"]);
  assert.deepEqual(rows(), []);
  await room.act("came-over");
  assert.equal(rows().length, 2);
  assert.match(rows()[0] ?? "", /^Autumn menu/);
  assert.match(rows()[1] ?? "", /^Oven timer/);
  assert.equal(acts(room, "go-on")[0]?.attrs?.["title"], "Autumn menu. Go on with this chat", "a name that is cut off can be read by pointing at it");
});

test("more than one page of them: every page asks for this project only", async () => {
  const { calls, fold } = await boot({ old: (i) => (i["cursor"] ? { sessions: [oven] } : { sessions: [menu], next: "100" }) });
  assert.deepEqual(fold(), ["Imported2"]);
  const asked = calls.filter((c) => c.cap === "sessions.list").map((c) => c.input["projectId"]);
  assert.deepEqual(asked, ["prj_web", "prj_web"]);
});

test("a press goes on with the chat in this project, opens it, and it is no longer under Imported", async () => {
  const { room, calls, fold } = await boot();
  await room.act("came-over");
  await room.act("go-on", { id: "isc_oven" });
  assert.deepEqual(calls.find((c) => c.cap === "sessions.continue")?.input, { conversationId: "isc_oven", destinationSpaceId: "spc_me", destinationScope: "personal", agentId: "agt_sage" });
  assert.equal(room.state.head?.thread.id, "th_new");
  assert.deepEqual(fold(), ["Imported1"]);
});

test("two quick presses go on with the chat once", async () => {
  const { room, calls } = await boot();
  await room.act("came-over");
  await Promise.all([room.act("go-on", { id: "isc_oven" }), room.act("go-on", { id: "isc_oven" })]);
  assert.equal(calls.filter((c) => c.cap === "sessions.continue").length, 1);
});

test("no agent to go on with, or a refusal: a sentence says so and the chat stays where it was", async () => {
  const none = await boot({ agents: [] });
  await none.room.act("came-over");
  await none.room.act("go-on", { id: "isc_oven" });
  assert.ok(none.room.state.notice);
  assert.equal(none.calls.some((c) => c.cap === "sessions.continue"), false);
  assert.equal(none.rows().length, 2);
  const no = await boot({ more: () => Promise.reject(new Error("no")) });
  await no.room.act("came-over");
  await no.room.act("go-on", { id: "isc_oven" });
  assert.ok(no.room.state.notice);
  assert.equal(no.rows().length, 2);
});

test("nothing came over, or it could not be read: no line at all", async () => {
  assert.deepEqual((await boot({ old: () => ({ sessions: [] }) })).fold(), []);
  assert.deepEqual((await boot({ old: () => ({ sessions: [], personalOnly: true }) })).fold(), []);
  assert.deepEqual((await boot({ old: () => Promise.reject(new Error("no")) })).fold(), []);
});

test("narrow, they are in the list behind the name, and typing finds one", async () => {
  const { room, fold, rows, text } = await boot({ width: 420 });
  assert.deepEqual(fold(), []);
  await room.act("menu");
  assert.deepEqual(fold(), ["Imported2"]);
  room.input("filter", "oven");
  assert.equal(rows().length, 1);
  assert.match(rows()[0] ?? "", /^Oven timer/);
  assert.doesNotMatch(text(), /No thread matches/);
});
