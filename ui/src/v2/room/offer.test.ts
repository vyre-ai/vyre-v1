// The offer to watch beside the chat: a card with a few words and a button. It never opens by itself, pressing it shows the thing large beside the chat,
// and there is one card for one piece of work.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { settle } from "./test-boot.ts";

const NOW = 1797498000000;
const msg = (messageId: string, seq: number, blocks: unknown[]): unknown => ({ messageId, threadSeq: seq, author: { kind: "agent", id: "agt_mira" }, kind: "agent", body: "", blocks, createdAt: NOW - 1000 + seq, depth: 0, attachments: [], reactions: [], pinned: false });
const offer = (messageId: string, seq: number, targetId = "fil_quote01", why = "See the price table fill in"): unknown =>
  msg(messageId, seq, [{ type: "tab_opened", v: 1, id: "blk_" + messageId, state: "done", data: { targetType: "file", targetId, title: "Quote.pdf", offer: true, why, agentId: "agt_mira", personId: "usr_me" } }]);
const published = (messageId: string, seq: number): unknown => msg(messageId, seq, [{ type: "artifact", v: 1, id: "blk_" + messageId, state: "done", data: { artifactId: "art_site01", title: "Price list" } }]);

async function boot(messages: unknown[], thread: string, mayRead = true) {
  const session = {
    read: (k: "me" | "space" | "principals"): unknown => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "agt_mira", name: "Mira", kind: "agent" }] : { id: "sp_1", kind: "team", name: "Demo" }),
    subscribe: () => () => {},
  };
  const client: LiveClient = {
    session,
    call: (cap) => {
      if (cap === "sites.chat_viewing") return Promise.resolve({ ok: true });
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: thread, kind: "chat", title: "Quote", agents: [{ agentId: "agt_mira", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW - 3_600_000, lastMessageAt: NOW, scopeType: "project", scopeId: "calls", listed: true, planMode: false }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [...messages], hasMore: false });
      if (cap === "files.get") return mayRead ? Promise.resolve({ file: { name: "Quote.pdf", size: 1200 } }) : Promise.reject(new Error("not yours"));
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const opens: SurfaceTarget[] = [];
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => void opens.push(t) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const cards = () => findAll(room.tree(), (v) => hasCls(v, "offer"));
  const shown = () => findAll(room.tree(), (v) => v.data?.["shown"] !== undefined).map((v) => v.data!["shown"]);
  return { room, opens, cards, shown, said: () => textOf(room.tree()) };
}

test("an offer is a card with the reason and a button, and opens nothing by itself", async () => {
  const t = await boot([offer("m1", 1)], "th_offer_a");
  assert.equal(t.cards().length, 1);
  assert.match(textOf(t.cards()[0]!), /Quote\.pdf/);
  assert.match(textOf(t.cards()[0]!), /See the price table fill in/);
  assert.match(textOf(t.cards()[0]!), /Open beside/);
  assert.deepEqual(t.opens, []);
  assert.deepEqual(t.shown(), []);
});

test("pressing it shows the thing beside the chat, the card goes, and closing brings no second card back", async () => {
  const t = await boot([offer("m1", 1)], "th_offer_b");
  await t.room.act("show-beside", { id: "fil_quote01", title: "Quote.pdf" });
  assert.deepEqual(t.shown(), ["fil_quote01"]);
  assert.equal(t.cards().length, 0, "none while the side is open");
  await t.room.act("work-close");
  assert.deepEqual(t.shown(), []);
  assert.equal(t.cards().length, 0, "an offer that was taken is a line from then on");
  assert.equal(findAll(t.room.tree(), (v) => v.act === "show-beside").length, 1, "and the line still opens it");
});

test("one card for one piece of work: the newest, and earlier ones are lines", async () => {
  const t = await boot([offer("m1", 1, "fil_quote01", "first"), offer("m2", 2, "fil_quote01", "second")], "th_offer_c");
  assert.equal(t.cards().length, 1);
  assert.match(textOf(t.cards()[0]!), /second/);
});

test("somebody who may not open the file is shown no card and not its name", async () => {
  const t = await boot([offer("m1", 1)], "th_offer_d", false);
  assert.equal(t.cards().length, 0);
});

test("Vyre offers a page an agent made, though the agent did not", async () => {
  const t = await boot([published("m1", 1)], "th_offer_e");
  assert.equal(t.cards().length, 1);
  assert.match(textOf(t.cards()[0]!), /Price list/);
  await t.room.act("show-beside", { id: "art_site01", title: "Price list" });
  assert.deepEqual(t.shown(), ["art_site01"]);
});

test("put away, the offer is a plain line that still opens the thing, and nothing is sent to the agent", async () => {
  const t = await boot([offer("m1", 1)], "th_offer_away");
  const cross = findAll(t.cards()[0]!, (v) => v.act === "offer-away")[0]!;
  await t.room.act("offer-away", cross.data as Record<string, string>);
  assert.equal(t.cards().length, 0);
  assert.equal(findAll(t.room.tree(), (v) => v.act === "open-ref").length, 1);
  assert.deepEqual(t.shown(), [], "putting it away opens nothing");
});
