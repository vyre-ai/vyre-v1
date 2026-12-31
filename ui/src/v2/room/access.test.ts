// Somebody asks for access in a chat: the one who may decide answers on the card, and nobody else learns what it is about.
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

const NOW = 1797498000000;
type Row = Parameters<typeof messagesOf>[0];
const block = (over: Record<string, unknown> = {}) => ({ type: "access_request", v: 1, id: "b", traceId: "t", data: { requestId: "arq_1", requester: "agt_b", resource: { type: "folder", id: "fld_x" }, resourceTitle: "Holiday photos", level: "view", note: "Written by the message", state: "waiting", ...over } });
const row = { messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [block()] } as unknown as Row;

interface Given {
  /** the request as the server has it */
  request?: Record<string, unknown>;
  /** whose request it is to this person */
  role?: "decides" | "asked" | "neither";
  /** the name on this person's own card; none when there is no card yet */
  title?: string | null;
  /** what the thing is called now; none when this person can not read it */
  now?: string;
  /** how many other requests stand before it */
  before?: number;
}

async function open(g: Given = {}) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const request: Record<string, unknown> = { id: "arq_1", requester: "agt_a", resource: { type: "folder", id: "fld_x" }, level: "edit", note: "To file the papers", state: "waiting", taskId: "tsk_1", at: NOW, ...g.request };
  const has: { title: string | null; now?: string; unread?: boolean; refuse: string; down: boolean } = { down: false, now: g.now, title: g.title === undefined ? "Zanzibar papers" : g.title, refuse: "" };
  const listeners: (() => void)[] = [];
  const changed = (): void => listeners.forEach((l) => l());
  const change = (state: string): void => { request["state"] = state; queueMicrotask(changed); };
  const role = g.role ?? "decides";
  const others = Array.from({ length: g.before ?? 0 }, (_, i) => ({ ...request, id: `arq_other${i}` }));
  const thread = { threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW, lastMessageAt: NOW, listed: true };
  const answers: Record<string, (i: Record<string, unknown>) => unknown> = {
    "threads.list": () => ({ threads: [thread] }),
    "chat.messages.list": () => ({ messages: [row], hasMore: false }),
    "engine.live_turns": () => ({ turns: [] }),
    "access.requests.list": (i) => {
      if (role !== (i["mine"] ? "asked" : "decides")) return { requests: [] };
      const all = [...others, request];
      const from = Number(i["cursor"] ?? 0);
      const to = from + 500;
      return { requests: all.slice(from, to), ...(to < all.length ? { next: String(to) } : {}) };
    },
    "tasks.get": () => {
      if (has.title === null) throw new Error("No such task.");
      return { task: { blocks: [block({ resourceTitle: has.title })] } };
    },
    "files.folder.get": () => {
      if (has.unread) throw new Error("Try again.");
      if (!has.now) throw Object.assign(new Error("You can not open this."), { code: "permission.no_grant" });
      return { folder: { name: has.now } };
    },
    "access.requests.approve": () => { if (has.refuse) throw new Error(has.refuse); change("granted"); return {}; },
    "access.requests.decline": () => { if (has.refuse) throw new Error(has.refuse); change("declined"); return {}; },
  };
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "agt_a", name: "Mira", kind: "agent" }, { id: "agt_b", name: "Otto", kind: "agent" }] : {}), subscribe: () => () => {} },
    call: async (cap, input) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      if (has.down) throw new Error("Can not reach the server.");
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
  const buttons = () => findAll(room.tree(), (v) => v.tag === "button" && v.act === "answer");
  const press = async (label: string): Promise<void> => {
    const b = buttons().find((x) => textOf(x) === label);
    assert.ok(b, `a button ${label}`);
    await room.act(b.act ?? "", b.data as Record<string, string>);
    await settle();
  };
  const sent = (cap: string) => calls.filter((c) => c.cap === cap).map((c) => c.input);
  return { room, request, has, change, changed, press, sent, buttons, cards: () => q(room, "askc").length, text: () => textOf(room.tree()) };
}

test("the card says what the server has, never what the message says", async () => {
  const s = await open();
  assert.equal(s.cards(), 1);
  assert.match(s.text(), /Mira asks to change the folder Zanzibar papers.*To file the papers/s);
  assert.doesNotMatch(s.text(), /Otto|Holiday photos|Written by the message|asks to see/);
  assert.deepEqual(s.buttons().map(textOf), ["Allow", "Don't allow"]);
});

test("Allow gives what the card says, once, and one line stays", async () => {
  const s = await open();
  await s.press("Allow");
  assert.deepEqual(s.sent("access.requests.approve"), [{ requestId: "arq_1", level: "edit" }]);
  assert.equal(s.cards(), 0);
  assert.match(s.text(), /Access given: Zanzibar papers/);
});

test("Don't allow gives nothing, and one line stays", async () => {
  const s = await open();
  await s.press("Don't allow");
  assert.deepEqual(s.sent("access.requests.decline"), [{ requestId: "arq_1" }]);
  assert.equal(s.sent("access.requests.approve").length, 0);
  assert.equal(s.cards(), 0);
  assert.match(s.text(), /Access not given: Zanzibar papers/);
});

for (const role of ["asked", "neither"] as const)
  test(`somebody who may not decide (${role}) has nothing to press and reads no name`, async () => {
    const s = await open({ role });
    assert.equal(s.cards(), 0);
    assert.match(s.text(), /Asked for access/);
    assert.doesNotMatch(s.text(), /Zanzibar|Holiday photos|folder/);
  });

for (const [when, title] of [["there is no card for this person yet", null], ["the server could not read the name", "this folder"]] as const)
  test(`no Allow for a thing without a name: ${when}`, async () => {
    const s = await open({ title });
    assert.equal(s.cards(), 0);
    assert.match(s.text(), /Asked for access/);
    s.has.title = "Zanzibar papers";
    s.changed();
    await settle();
    assert.equal(s.cards(), 1, "the card shows once it can say what it is about");
    assert.match(s.text(), /the folder Zanzibar papers/);
  });

test("decided on another screen: the card goes", async () => {
  const s = await open();
  s.change("declined");
  await settle();
  assert.equal(s.cards(), 0);
  assert.match(s.text(), /Access not given/);
});

test("decided by somebody else during the press: the card says so, not the refusal", async () => {
  const s = await open();
  s.request["state"] = "declined";
  s.has.refuse = "Already decided.";
  await s.press("Allow");
  assert.equal(s.cards(), 0);
  assert.match(s.text(), /Access not given/);
  assert.doesNotMatch(s.text(), /Already decided/);
});

test("a refused Allow says why, and the card stays", async () => {
  const s = await open();
  s.has.refuse = "You cannot give more access than you hold yourself.";
  await s.press("Allow");
  assert.equal(s.cards(), 1);
  assert.match(s.text(), /You cannot give more access/);
});

test("a request behind many others is still found", async () => {
  const s = await open({ before: 600 });
  assert.equal(s.cards(), 1);
});

for (const label of ["Allow", "Don't allow"])
  test(`the line drops during ${label}: the card stays, and can be answered when the line is back`, async () => {
    const s = await open();
    s.has.down = true;
    await s.press(label);
    assert.equal(s.cards(), 1);
    assert.match(s.text(), /Can not reach the server/);
    s.has.down = false;
    s.changed();
    await settle();
    assert.equal(s.cards(), 1);
    await s.press(label);
    assert.equal(s.cards(), 0);
    assert.match(s.text(), label === "Allow" ? /Access given/ : /Access not given/);
  });

test("a renamed thing shows its name of now, also on a card that is already open", async () => {
  const s = await open({ now: "Lunch menus", title: "Lunch menus" });
  assert.match(s.text(), /the folder Lunch menus/);
  s.has.now = "Salaries";
  s.changed();
  await settle();
  assert.match(s.text(), /the folder Salaries/);
  assert.doesNotMatch(s.text(), /Lunch menus/);
});

test("the name could not be read just now: the old name is not shown as if it were true", async () => {
  const s = await open({ now: "Lunch menus", title: "Lunch menus" });
  s.has.now = "Salaries";
  s.has.unread = true;
  s.has.refuse = "Busy.";
  await s.press("Allow");
  assert.equal(s.cards(), 1, "the open card stays");
  s.has.unread = false;
  s.changed();
  await settle();
  assert.match(s.text(), /the folder Salaries/);
});

test("somebody who decides but can not open the thing reads the name from their own card", async () => {
  const s = await open({ title: "Lunch menus" });
  assert.match(s.text(), /the folder Lunch menus/);
});
