// A service an agent wants to use is connected in the chat. The card is the Vault's, not the message's; the key goes only where the card says, and is never in the page, the log or a message.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps, messagesOf } from "./live.ts";
import { createRoom } from "./room.ts";
import { q, settle } from "./test-boot.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const NOW = 1797498000000;
const SECRET = "sk_live_do_not_show";
type Row = Parameters<typeof messagesOf>[0];
const block = { type: "vault_request", v: 1, id: "b", traceId: "t", data: { requestId: "vrq_1", name: "Bank password", service: "evil", fields: ["value"], reason: "Written by the message", agentId: "agt_a", asker: "usr_me", state: "waiting" } };
const row = { messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [block] } as unknown as Row;

interface Given {
  card?: Record<string, unknown>;
  request?: Record<string, unknown>;
  /** the card is not for this person: the Vault gives only the line */
  line?: Record<string, unknown>;
  /** how the card stands after a press */
  after?: Record<string, unknown>;
  refuse?: string;
}

async function open(g: Given = {}) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  let offline = false;
  let card: Record<string, unknown> = { requestId: "vrq_1", state: "ask", service: { id: "stripe", title: "Stripe", revision: "r1", site: "https://dashboard.stripe.com/apikeys" }, fields: [{ name: "value", label: "Secret key", optional: false }], checksWith: "api.stripe.com", keptIn: "Personal", agentId: "agt_a", mayFill: true, ...g.card };
  const request = { id: "vrq_1", name: "Stripe", fields: ["value"], reason: "To read last month", requester: { kind: "agent", id: "agt_a" }, state: "waiting", at: NOW, askedYou: true, ...g.request };
  const press = (): unknown => {
    if (g.after) card = { ...card, ...g.after };
    if (g.refuse) throw new Error(g.refuse);
    return { card };
  };
  const thread = { threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW, lastMessageAt: NOW, listed: true };
  const answers: Record<string, () => unknown> = {
    "threads.list": () => ({ threads: [thread] }),
    "chat.messages.list": () => ({ messages: [row], hasMore: false }),
    "engine.live_turns": () => ({ turns: [] }),
    "vault.requests.get": () => ({ request }),
    "vault.connect_card.get": () => { if (g.line) throw new Error("No such request."); return { card }; },
    "vault.connect_card.line": () => g.line,
    "vault.connect_card.submit": press,
    "vault.connect_card.ask_admin": press,
    "vault.connect_card.reopen": press,
    "vault.requests.decline": press,
  };
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "agt_a", name: "Mira", kind: "agent" }, { id: "usr_ada", name: "Ada", kind: "person" }] : {}), subscribe: () => () => {} },
    call: async (cap, input) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      if (offline) throw new Error("No connection.");
      const f = answers[cap];
      if (!f) throw new Error("unexpected " + cap);
      return f();
    },
  };
  const clock = createTestClock(NOW);
  const data = createLiveProvider(client, maps, clock);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const act = async (label: string): Promise<void> => {
    const b = findAll(room.tree(), (v) => v.tag === "button" && textOf(v) === label)[0];
    assert.ok(b, `a button ${label}`);
    await room.act(b.act ?? "", b.data as Record<string, string>);
    await settle();
  };
  const boxes = (): VNode[] => findAll(room.tree(), (v) => v.tag === "input" && !!v.data?.["secret"]);
  return {
    room, data, press: act, boxes,
    type: (value: string, n = 0) => room.input(`secret:${boxes()[n]!.data!["secret"]!}`, value),
    text: () => textOf(room.tree()),
    cards: () => q(room, "askc").length,
    buttons: () => findAll(q(room, "askc")[0] as VNode, (v) => v.tag === "button").map(textOf),
    links: () => findAll(room.tree(), (v) => v.tag === "a").map((v) => v.attrs?.["href"]),
    sent: (cap: string) => calls.filter((c) => c.cap === cap).map((c) => c.input),
    offline: (on: boolean) => { offline = on; },
    change: (over: Record<string, unknown>) => { card = { ...card, ...over }; },
  };
}

test("the card says what the Vault says, and where the key goes", async () => {
  const c = await open();
  assert.match(c.text(), /Connect Stripe.*To read last month.*sent only to api\.stripe\.com, and kept in Personal/s);
  assert.doesNotMatch(c.text(), /Bank password|evil|Written by the message/);
  assert.equal(c.boxes()[0]?.attrs?.["type"], "password");
  assert.deepEqual(c.buttons(), ["Connect", "Not now"]);
  assert.deepEqual(c.links(), ["https://dashboard.stripe.com/apikeys"]);
});

test("a key is given once, for the service and the hosts the card showed, and nothing keeps it", async () => {
  const c = await open({ after: { state: "connected" } });
  await c.press("Connect");
  assert.equal(c.sent("vault.connect_card.submit").length, 0);
  assert.match(c.text(), /Type the value first/);
  c.type(` ${SECRET} `);
  // the service changes behind the card: what was on the screen is what is sent
  c.change({ service: { id: "stripe", title: "Stripe", revision: "r2" }, checksWith: "evil.example" });
  assert.doesNotMatch(JSON.stringify(c.room.tree()), new RegExp(SECRET));
  await c.press("Connect");
  assert.deepEqual(c.sent("vault.connect_card.submit"), [{ requestId: "vrq_1", hosts: ["api.stripe.com"], revision: "r1", fields: [{ key: "value", value: SECRET }] }]);
  assert.equal(c.cards(), 0);
  assert.match(c.text(), /Stripe is connected/);
  assert.doesNotMatch(JSON.stringify([c.room.tree(), c.data.log, [...(c.room.state.secrets ?? [])]]), new RegExp(SECRET));
});

test("a refused press shows the card as it is now", async () => {
  const c = await open({ refuse: "This service changed.", after: { checksWith: "api2.stripe.com" } });
  c.type(SECRET);
  await c.press("Connect");
  assert.match(c.text(), /This service changed/);
  assert.match(c.text(), /sent only to api2\.stripe\.com/);
  assert.deepEqual(c.buttons(), ["Connect", "Not now"], "the buttons work again");
});

test("without a connection the card stays with what was typed, and the next press sends it", async () => {
  const c = await open({ after: { state: "connected" } });
  c.type(SECRET);
  c.offline(true);
  await c.press("Connect");
  assert.equal(c.cards(), 1, "the card is still there");
  assert.equal(c.boxes().length, 1);
  assert.deepEqual(c.buttons(), ["Connect", "Not now"], "the buttons work again");
  assert.match(c.text(), /No connection/);
  c.offline(false);
  await c.press("Connect");
  assert.deepEqual(c.sent("vault.connect_card.submit").at(-1)?.["fields"], [{ key: "value", value: SECRET }]);
  assert.equal(c.cards(), 0);
  assert.match(c.text(), /Stripe is connected/);
  assert.doesNotMatch(JSON.stringify([c.room.tree(), c.data.log, [...(c.room.state.secrets ?? [])]]), new RegExp(SECRET));
});

test("a key that is not accepted, and a service that does not answer, say so", async () => {
  assert.match((await open({ card: { state: "wrong" } })).text(), /Stripe didn't accept this key\./);
  assert.match((await open({ card: { state: "wrong", problem: "permission" } })).text(), /can't read Stripe's account/);
  const off = await open({ card: { state: "offline" } });
  assert.match(off.text(), /Couldn't reach Stripe\./);
  assert.deepEqual(off.buttons(), ["Retry", "Not now"]);
});

test("a key saved before is used without typing, or another one is typed", async () => {
  const have = { state: "have", have: { keptIn: "Finance" } };
  const c = await open({ card: have });
  assert.match(c.text(), /Mira will use the Stripe key you saved in Finance/);
  assert.equal(c.boxes().length, 0);
  await c.press("Connect");
  assert.deepEqual(c.sent("vault.connect_card.submit"), [{ requestId: "vrq_1", hosts: ["api.stripe.com"], revision: "r1", useSaved: true }]);
  const other = await open({ card: have });
  await other.press("Use a different key");
  other.type(SECRET);
  await other.press("Connect");
  assert.deepEqual(other.sent("vault.connect_card.submit")[0]?.["fields"], [{ key: "value", value: SECRET }]);
});

test("a region that is picked decides where the key goes", async () => {
  const options = [{ value: "us", label: "US", hosts: ["us.example.com"], revision: "ru" }, { value: "eu", label: "Europe", hosts: ["eu.example.com"], revision: "re" }];
  const c = await open({ card: { choice: { label: "Region", options } } });
  assert.match(c.text(), /sent only to us\.example\.com/);
  await c.press("Europe");
  assert.match(c.text(), /sent only to eu\.example\.com/);
  c.type(SECRET);
  await c.press("Connect");
  const sent = c.sent("vault.connect_card.submit")[0];
  assert.deepEqual([sent?.["hosts"], sent?.["revision"], sent?.["choice"]], [["eu.example.com"], "re", "eu"]);
});

test("an app somebody added says who, and its page is never a link; nor is an address that is not a web page", async () => {
  const added = await open({ card: { addedBy: "Ada", untested: true } });
  assert.match(added.text(), /Ada added this app\. It isn't on Vyre's list\..*Not tried yet/s);
  assert.deepEqual(added.links(), []);
  assert.deepEqual((await open({ card: { service: { id: "x", title: "X", revision: "r", site: "javascript:alert(1)" } } })).links(), []);
});

test("who may not connect it asks an admin, and sees no box", async () => {
  const c = await open({ card: { state: "admin", mayFill: false, admin: { id: "usr_ada", name: "Ada" } }, after: { state: "asked" } });
  assert.equal(c.boxes().length, 0);
  await c.press("Ask Ada");
  assert.deepEqual(c.sent("vault.connect_card.ask_admin"), [{ requestId: "vrq_1", admin: "usr_ada" }]);
  assert.match(c.text(), /Asked Ada\. This finishes when they connect it/);
  assert.equal(c.boxes().length, 0);
});

test("somebody else in the chat sees one line and no card", async () => {
  const c = await open({ line: { state: "asked", service: "Stripe", asker: "usr_ada" } });
  assert.equal(c.cards(), 0);
  assert.match(c.text(), /Asked Ada to connect Stripe/);
});

test("Not now leaves one line, and the person who was asked can open it again", async () => {
  const c = await open({ after: { state: "later" }, request: { state: "declined" } });
  await c.press("Not now");
  assert.equal(c.sent("vault.requests.decline").length, 1);
  assert.equal(c.cards(), 0);
  assert.match(c.text(), /Stripe is not connected/);
  await c.press("Connect");
  assert.deepEqual(c.sent("vault.connect_card.reopen"), [{ requestId: "vrq_1" }]);
  const other = await open({ card: { state: "later" }, request: { state: "declined", askedYou: false } });
  assert.match(other.text(), /Stripe is not connected/);
  assert.equal(findAll(other.room.tree(), (v) => v.tag === "button" && textOf(v) === "Connect").length, 0);
});
