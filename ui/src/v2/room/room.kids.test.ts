// The project\x27s chat: threads show under the message they came from, the line above the box says each agent once, and the lead is named as lead.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const NOW = 1797498000000;
const said = (messageId: string, threadSeq: number, createdAt: number) => ({ messageId, threadSeq, author: { kind: "agent", id: "agt_mira" }, kind: "text", body: messageId, blocks: [], createdAt });
const thread = (threadId: string, title: string, createdAt: number, more: Record<string, unknown> = {}) => ({ threadId, kind: "chat", title, agents: [{ agentId: "agt_mira", mode: "lead" }], members: [], createdAt, listed: true, planMode: false, projectId: "prj_web", ...more });

async function boot(threads: unknown[]) {
  const answers: Record<string, () => unknown> = {
    "goals.get": () => ({ goal: { id: "goal_web", projectId: "prj_web", leadAgentId: "agt_mira" } }),
    "projects.get": () => ({ project: { projectId: "prj_web", title: "New site", channelId: "chn_web", lead: "agt_mira" } }),
    "channels.get": () => ({ channel: { channelId: "chn_web", mainThreadId: "th_main", agents: [{ agentId: "agt_mira", mode: "lead" }] } }),
    "projects.members.list": () => ({ members: [{ principal: "agt_mira", kind: "agent", role: "lead" }] }),
    "threads.list_with_state": () => ({ threads: [thread("th_main", "Main", 1), ...threads], total: 0 }),
    "chat.messages.list": () => ({ messages: [said("first", 1, NOW - 3000), said("second", 2, NOW - 1000)], hasMore: false }),
    "threads.mark_read": () => ({ unread: 0 }),
  };
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "agt_mira", name: "Mira", kind: "agent" }] : {}), subscribe: () => () => {} },
    call: (cap) => (answers[cap] ? Promise.resolve(answers[cap]!()) : Promise.reject(new Error("unexpected " + cap))),
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "goal_web", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  room.setWidth(1200);
  await room.ready;
  return room;
}

/** Every node that carries this class. */
const all = (n: VNode | string | null, cls: string): VNode[] => (!n || typeof n === "string" ? [] : [...((n.cls ?? "").split(" ").includes(cls) ? [n] : []), ...n.children.flatMap((k) => all(k, cls))]);
/** The chat\x27s messages and thread rows in reading order. */
const order = (tree: VNode): string[] => (all(tree, "rm-conv")[0]?.children ?? []).flatMap((k) => (typeof k === "string" || !k ? [] : k.cls === "rm-kids" ? all(k, "rm-kid").map((x) => "  " + textOf(x)) : /\bmsg\b/.test(k.cls ?? "") ? [k.data?.["mk"] ?? ""] : []));

test("a thread nobody started from a message stands under the last message said before it", async () => {
  const room = await boot([thread("th_a", "Contact form", NOW - 2000), thread("th_b", "Launch list", NOW - 500, { closedAt: NOW - 100 }), thread("th_old", "Older", NOW - 9000)]);
  const seen = order(room.tree());
  assert.equal(seen[0], "first");
  assert.match(seen[1] ?? "", /Contact form/);
  assert.equal(seen[2], "second");
  assert.match(seen[3] ?? "", /Launch list/);
  assert.equal(seen.length, 4, "a thread older than every message shown stands under none");
});

test("a thread started from a message stays under that message", async () => {
  const room = await boot([thread("th_a", "Contact form", NOW - 500, { parentThreadId: "th_main", parentMessageId: "first" })]);
  assert.match(order(room.tree())[1] ?? "", /Contact form/);
});

test("the line above the box says each agent once, and what they are doing when that is known", async () => {
  const at = (threadId: string, line: string, agent = "agt_mira") => thread(threadId, threadId, NOW - 500, { agents: [{ agentId: agent, mode: "lead" }], line, lineKind: "running", working: true });
  const room = await boot([at("th_a", "Mira is working"), at("th_b", "Mira is testing the form"), at("th_c", "Otto is working", "agt_otto"), at("th_d", "Sage is working", "agt_sage"), at("th_e", "Otto is working", "agt_otto")]);
  assert.equal(textOf(all(room.tree(), "rm-now")[0]!.children.at(-1)!), "Mira is testing the form. Otto and Sage are working.");
});

test("the project\x27s lead is called lead in the message box, even alone on the team", async () => {
  const room = await boot([]);
  assert.equal(textOf(all(room.tree(), "role")[0] ?? null), "lead");
});
