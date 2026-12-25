// A key an agent is missing is asked for and given in the chat. What is typed goes to the Vault and is never in the page, the log or a message.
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
const need = (over: Record<string, unknown> = {}) => ({ type: "vault_request", v: 1, id: "b", traceId: "t", data: { requestId: "vrq_1", name: "Bank password", fields: ["value"], reason: "Written by the message", agentId: "agt_a", asker: "usr_me", state: "waiting", ...over } });
const row = (id: string, blocks: unknown[]): Row => ({ messageId: id, threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false, blocks }) as unknown as Row;

interface Given {
  /** the request as the Vault has it */
  request?: Record<string, unknown>;
  /** it is this person who may answer */
  mine?: boolean;
  /** shared folders, and which of them the agent can use */
  folders?: Record<string, boolean>;
  rows?: Row[];
  refuse?: string;
}

async function open(g: Given = {}) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const request: Record<string, unknown> = { id: "vrq_1", name: "Stripe", fields: ["value"], reason: "To read last month", requester: { kind: "agent", id: "agt_a" }, state: "waiting", at: NOW, askedYou: true, ...g.request };
  const folders = { ...g.folders };
  const listeners: (() => void)[] = [];
  const change = (state: string): void => { request["state"] = state; queueMicrotask(() => listeners.forEach((l) => l())); };
  const has = { refuse: g.refuse };
  const thread = { threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW, lastMessageAt: NOW, listed: true };
  const answers: Record<string, (i: Record<string, unknown>) => unknown> = {
    "threads.list": () => ({ threads: [thread] }),
    "chat.messages.list": () => ({ messages: g.rows ?? [row("m1", [need()])], hasMore: false }),
    "engine.live_turns": () => ({ turns: [] }),
    "vault.requests.get": () => { if (has.refuse === "get") throw Object.assign(new Error("No such request."), { code: "validation.not_found" }); return { request }; },
    "vault.requests.list": () => ({ requests: g.mine === false ? [] : [{ id: "vrq_1" }], total: 1 }),
    "vault.folders.list": () => { if (has.refuse === "folders") throw new Error("no answer"); return { folders: Object.keys(folders).map((id) => ({ id, name: id })) }; },
    "access.clears": (i) => ({ clears: folders[(i["target"] as { id: string }).id] === true }),
    "vault.folders.create": () => { folders["vf_new"] = true; return { folder: { id: "vf_new" } }; },
    "vault.requests.fulfil": () => { if (has.refuse === "fulfil") throw new Error("That folder is restricted."); change("fulfilled"); return { request }; },
    "vault.requests.decline": () => { change("declined"); return { request }; },
  };
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "agt_a", name: "Mira", kind: "agent" }, { id: "agt_b", name: "Otto", kind: "agent" }] : {}), subscribe: () => () => {} },
    call: async (cap, input) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      const f = answers[cap];
      if (!f) throw new Error("unexpected " + cap);
      return f(input as Record<string, unknown>);
    },
  };
  const clock = createTestClock(NOW);
  const data = createLiveProvider(client, maps, clock);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const card = (): VNode => q(room, "askc")[0] as VNode;
  const press = async (label: string): Promise<void> => {
    const b = findAll(card(), (v) => v.tag === "button" && textOf(v) === label)[0];
    assert.ok(b, `a button ${label}`);
    await room.act(b.act ?? "", b.data as Record<string, string>);
    await settle();
  };
  const type = (value: string, n = 0): void => {
    const box = findAll(card(), (v) => v.tag === "input")[n]!;
    room.input(`secret:${box.data!["secret"]!}`, value);
  };
  return { room, calls, change, card, press, type, data, has, buttons: () => findAll(card(), (v) => v.tag === "button").map(textOf), sent: (cap: string) => calls.filter((c) => c.cap === cap).map((c) => c.input) };
}

test("the card says what the Vault says, not what the message says", async () => {
  const { card } = await open({ request: { requester: { kind: "agent", id: "agt_b" } } });
  assert.match(textOf(card()), /Otto needs the Stripe key.*To read last month/s);
  assert.doesNotMatch(textOf(card()), /Bank password|Written by the message|Mira/);
  const own = await open({ request: { name: "My_API key" } });
  assert.match(textOf(own.card()), /Mira needs the My API key/, "a name that ends in key is not doubled");
});

test("a key is given: it goes to the Vault once, and one line stays", async () => {
  const { room, card, press, type, sent, data } = await open();
  assert.equal(findAll(card(), (v) => v.tag === "input")[0]?.attrs?.["type"], "password");
  assert.match(textOf(card()), /Only you can use it through Mira/);
  await press("Save");
  assert.equal(sent("vault.requests.fulfil").length, 0, "nothing typed, nothing sent");
  assert.match(textOf(room.tree()), /Type the value first/);
  type(` ${SECRET} `);
  assert.doesNotMatch(JSON.stringify(room.tree()), new RegExp(SECRET), "the value is never in the page tree");
  await press("Save");
  assert.deepEqual(sent("vault.requests.fulfil"), [{ requestId: "vrq_1", fields: [{ key: "value", value: SECRET }], audience: "asker" }]);
  assert.equal(q(room, "askc").length, 0);
  assert.match(textOf(room.tree()), /Key added: Stripe/);
  assert.doesNotMatch(JSON.stringify([room.tree(), data.log, [...(room.state.secrets ?? [])]]), new RegExp(SECRET), "nothing keeps it");
});

test("every value of a key with several is asked for", async () => {
  const { press, type, sent, room } = await open({ request: { fields: ["client_id", "client_secret"] } });
  type("one");
  await press("Save");
  assert.equal(sent("vault.requests.fulfil").length, 0);
  assert.match(textOf(room.tree()), /Type the value first/);
  type("two", 1);
  await press("Save");
  assert.deepEqual(sent("vault.requests.fulfil")[0]?.["fields"], [{ key: "client_id", value: "one" }, { key: "client_secret", value: "two" }]);
});

test("a refused key says why, stays typed, and can be sent again", async () => {
  const { room, press, type, sent, has } = await open({ refuse: "fulfil" });
  type(SECRET);
  await press("Save");
  assert.match(textOf(room.tree()), /That folder is restricted/);
  has.refuse = undefined;
  await press("Save");
  assert.equal(sent("vault.requests.fulfil").length, 2);
  assert.match(textOf(room.tree()), /Key added: Stripe/);
});

test("a no gives nothing, and what was typed is dropped", async () => {
  const { room, press, type, sent } = await open();
  type(SECRET);
  await press("Deny");
  assert.deepEqual(sent("vault.requests.decline"), [{ requestId: "vrq_1" }]);
  assert.equal(sent("vault.requests.fulfil").length, 0);
  assert.match(textOf(room.tree()), /Key not given: Stripe/);
  assert.equal(room.state.secrets?.size ?? 0, 0);
});

test("anyone may use it only when there is a shared folder the agent can use, and only when picked", async () => {
  const none = await open({ folders: { vf_locked: false } });
  assert.doesNotMatch(textOf(none.card()), /Anyone who asks/);
  const some = await open({ folders: { vf_locked: false, vf_open: true } });
  assert.match(textOf(some.card()), /Who can use it through Mira\?/);
  await some.press("Anyone who asks this agent");
  some.type(SECRET);
  await some.press("Save");
  assert.deepEqual(some.sent("vault.requests.fulfil"), [{ requestId: "vrq_1", folderId: "vf_open", fields: [{ key: "value", value: SECRET }], audience: "anyone" }]);
});

test("a manager who answers for somebody else keeps it in a shared folder, and can make one", async () => {
  const { card, press, type, sent, buttons } = await open({ request: { askedYou: undefined } });
  assert.deepEqual(buttons(), ["Make a shared folder", "Deny"], "no Save while there is nowhere to keep it");
  assert.match(textOf(card()), /Every agent in this Space can use keys kept in a shared folder/);
  await press("Make a shared folder");
  assert.deepEqual(sent("vault.folders.create"), [{ name: "Mira keys", scope: "shared", idempotencyKey: "kr-vrq_1-team" }]);
  type(SECRET);
  await press("Save");
  assert.equal(sent("vault.requests.fulfil")[0]?.["folderId"], "vf_new");
  assert.equal(sent("vault.requests.fulfil")[0]?.["audience"], "asker");
});

test("folders that could not be read are not taken for none", async () => {
  const manager = await open({ refuse: "folders", request: { askedYou: undefined }, folders: { vf_open: true } });
  assert.doesNotMatch(textOf(manager.room.tree()), /Make a shared folder/);
  assert.match(textOf(manager.room.tree()), /Needs a key: Bank password/, "the quiet line of the message");
  const asked = await open({ refuse: "folders", folders: { vf_open: true } });
  asked.type(SECRET);
  await asked.press("Save");
  assert.equal(asked.sent("vault.requests.fulfil")[0]?.["folderId"], undefined, "the one who was asked keeps it in their own Vault, which needs no folder");
});

test("somebody who may not answer sees who it waits for, never a box", async () => {
  const { card, buttons, calls } = await open({ mine: false, request: { askedYou: undefined } });
  assert.match(textOf(card()), /Asked an admin to add it\. It carries on when they do\./);
  assert.deepEqual(buttons(), []);
  assert.equal(findAll(card(), (v) => v.tag === "input").length, 0);
  assert.equal(calls.some((c) => c.cap === "vault.folders.list"), false);
});

test("a request answered elsewhere closes, one taken back leaves nothing, one you may not read is a quiet line", async () => {
  const done = await open();
  done.type(SECRET);
  done.change("fulfilled");
  await settle();
  assert.equal(q(done.room, "askc").length, 0);
  assert.match(textOf(done.room.tree()), /Key added: Stripe/);
  assert.equal(done.room.state.secrets?.size ?? 0, 0, "a half typed key is dropped");
  const back = await open({ request: { state: "canceled" } });
  assert.equal(q(back.room, "askc").length, 0);
  assert.doesNotMatch(textOf(back.room.tree()), /Stripe|Bank/);
  const hidden = await open({ refuse: "get" });
  assert.equal(q(hidden.room, "askc").length, 0);
  assert.match(textOf(hidden.room.tree()), /Needs a key: Bank password/);
});

test("the same request asked twice is one card", async () => {
  const { room } = await open({ rows: [row("m1", [need()]), row("m2", [need()])] });
  assert.equal(q(room, "askc").length, 1);
});
