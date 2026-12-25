// "Open it here": the open chat opens what the agent's new line names, once, for the person it was for; the line opens it when pressed.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { POLL_MS, VIEWING_MS } from "./watches.ts";
import { settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import type { SurfaceCtx, SurfaceTarget } from "../surface.ts";

const NOW = 1797498000000;

const line = (messageId: string, seq: number, personId: string, at: number, title = "Leads.xlsx"): unknown => ({
  messageId,
  threadSeq: seq,
  author: { kind: "agent", id: "agt_mira" },
  kind: "agent",
  body: "",
  blocks: [{ type: "tab_opened", v: 1, id: "blk_" + messageId, state: "done", data: { targetType: "file", targetId: "fil_leads01", title, agentId: "agt_mira", personId } }],
  createdAt: at,
  depth: 0,
  attachments: [],
  reactions: [],
  pinned: false,
});

async function boot(first: unknown[], thread: string, mayRead = true) {
  const messages = [...first];
  const said: unknown[] = [];
  const session = {
    read: (k: "me" | "space" | "principals"): unknown => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "agt_mira", name: "Mira", kind: "agent" }] : { id: "sp_1", kind: "team", name: "Demo" }),
    subscribe: () => () => {},
  };
  const client: LiveClient = {
    session,
    call: (cap, input) => {
      if (cap === "sites.chat_viewing") return Promise.resolve(void said.push(input) ?? { ok: true });
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: thread, kind: "chat", title: "Leads", agents: [{ agentId: "agt_mira", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW - 3_600_000, lastMessageAt: NOW, scopeType: "project", scopeId: "calls", listed: true, planMode: false }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [...messages], hasMore: false });
      if (cap === "files.get") return mayRead ? Promise.resolve({ file: { name: "Leads.xlsx", size: 1200 } }) : Promise.reject(new Error("not yours"));
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const opens: SurfaceTarget[] = [];
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => void opens.push(t) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  const arrive = async (m: unknown): Promise<void> => {
    messages.push(m);
    for (let i = 0; i < 3; i++) {
      clock.advance(POLL_MS);
      await settle();
    }
  };
  return { room, opens, arrive, said, clock };
}

const WANT = { kind: "file", id: "fil_leads01", title: "Leads.xlsx" };

test("a new line meant for me opens the file beside the chat, once", async () => {
  const t = await boot([], "th_a");
  await t.arrive(line("m1", 1, "usr_me", NOW));
  assert.deepEqual(t.opens, [WANT]);
  await t.arrive({ ...(line("m2", 2, "usr_other", NOW) as object) });
  assert.deepEqual(t.opens, [WANT], "drawn again, it is not opened again, and somebody else's line opens nothing here");
});

test("a line that was there when the chat was read opens nothing by itself, and opens when pressed", async () => {
  const t = await boot([line("m1", 1, "usr_me", NOW - 1000)], "th_b");
  await t.arrive(line("m2", 2, "usr_other", NOW));
  assert.deepEqual(t.opens, []);
  assert.match(textOf(t.room.tree()), /Opened Leads\.xlsx/);
  await t.room.act("open-ref", { id: "fil_leads01", title: "Leads.xlsx" });
  assert.deepEqual(t.opens, [WANT]);
});

test("an old line that reaches the screen late opens nothing", async () => {
  const t = await boot([], "th_c");
  await t.arrive(line("m1", 1, "usr_me", NOW - 3_600_000));
  assert.deepEqual(t.opens, []);
});

test("the open chat says it is on screen, at once and again while it stays open", async () => {
  const t = await boot([], "th_d");
  assert.deepEqual(t.said, [{ threadId: "th_d" }]);
  t.clock.advance(VIEWING_MS);
  await settle();
  assert.equal(t.said.length, 2);
});

// an agent that gives no name leaves the server the id to show, and a sealed chat leaves it the word "file"
for (const [i, title] of ["fil_leads01", "file"].entries()) {
  test(`a line that came with "${title}" for a name says the file's own name, and opens it by that name`, async () => {
    const t = await boot([], "th_name" + i);
    await t.arrive(line("m1", 1, "usr_me", NOW, title));
    assert.match(textOf(t.room.tree()), /Opened Leads\.xlsx/);
    assert.deepEqual(t.opens, [WANT]);
  });
}

test("a file this person may not open is said as a file, never an id", async () => {
  const t = await boot([line("m1", 1, "usr_me", NOW - 1000, "fil_leads01")], "th_no", false);
  assert.match(textOf(t.room.tree()), /Opened a file/);
  assert.doesNotMatch(textOf(t.room.tree()), /fil_leads01|Opened file/);
});
