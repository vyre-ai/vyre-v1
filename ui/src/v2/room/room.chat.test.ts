// A chat that belongs to no project, opened alone as "c:<thread>" (what the shell's ask bar does): the person's sentence, the reply as it is written, and a held approval.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps, messagesOf } from "./live.ts";
import { invitedViews } from "./invited.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, hasCls, textOf, walk } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { boot, q, settle } from "./test-boot.ts";

const NOW = 1797498000000;

test("opened alone, the head is the chat's name and there is no thread menu", async () => {
  const { room } = await boot({ id: "c:v3" });
  assert.equal(room.state.view?.thread.id, "v3");
  assert.equal(room.state.head?.solo, true);
  assert.equal(textOf(q(room, "rm-proj")[0] as VNode), "Version 3 copy");
  assert.equal(q(room, "rm-thread").length, 0);
  await room.act("menu");
  assert.equal(room.state.menu.open, false);
  assert.equal(room.state.threads.length, 1, "only its own row");
});

function stub(real = false): { client: LiveClient; calls: { cap: string; input: unknown }[] } {
  const calls: { cap: string; input: unknown }[] = [];
  let parked = true;
  const listeners: (() => void)[] = [];
  const row = { threadId: "th_c", kind: "chat", title: "What is on today?", agents: [{ agentId: "agt_asst", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW - 120_000, lastMessageAt: NOW - 60_000, listed: true, planMode: false };
  const other = { ...row, threadId: "th_other", title: "Something else" };
  const msg = (id: string, seq: number, author: { kind: string; id: string }, kind: string, body: string, blocks: unknown[] = []) => ({ messageId: id, threadSeq: seq, author, kind, body, blocks, createdAt: NOW - 120_000 + seq, depth: 0, attachments: [], reactions: [], pinned: false });
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: {
      read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "agt_asst", name: "Assistant", kind: "agent" }] : {}),
      subscribe: () => () => {},
    },
    call: (cap, input) => {
      calls.push({ cap, input });
      if (cap === "threads.list") return Promise.resolve({ threads: [other, row] });
      if (cap === "chat.messages.list")
        return Promise.resolve({
          messages: [
            msg("m1", 1, { kind: "person", id: "usr_me" }, "text", "Send Dana the price for 40 seats"),
            msg("m2", 2, { kind: "agent", id: "agt_asst" }, "agent", "", parked || real ? [{ type: "turn_status", v: 1, id: "b1", traceId: "t", state: "waiting", data: { state: "waiting", taskId: "tk_1" } }] : []),
          ],
          hasMore: false,
        });
      if (cap === "tasks.get") return Promise.resolve({ task: { id: "tk_1", state: parked ? "awaiting_approval" : "canceled", title: "Send the price to Dana Kim", summary: "It goes out from your address, once.", blocks: [{ type: "approval", data: { cap: "mail.send", act: "send", input: { to: [{ address: "dana.kim@tidewater.example", name: "Dana Kim" }], subject: "Price for 40 seats", text: "Hi Dana,\n\n$29 a seat a month.\n\nJordan" } } }], actions: [] } });
      if (cap === "tasks.act") {
        parked = false;
        queueMicrotask(() => listeners.forEach((l) => l()));
        return Promise.resolve({});
      }
      if (cap === "engine.live_turns") return Promise.resolve({ turns: parked ? [] : [{ turnId: "tu1", agentId: "agt_asst", text: "so far", step: "writing the email" }] });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  return { client, calls };
}

test("a held approval shows as a card with what it asks, Allow runs tasks.act, and the card goes", async () => {
  const { client, calls } = stub();
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  assert.equal(room.state.view?.thread.id, "th_c", "the chat that was asked for, not the other one");
  assert.equal(room.state.head?.solo, true);
  const t = textOf(room.tree());
  assert.match(t, /Send Dana the price for 40 seats/, "the person's sentence");
  const card = q(room, "askc")[0] as VNode;
  assert.match(textOf(card), /Let Assistant email dana\.kim@tidewater\.example\?/);
  for (const part of [/To.*Dana Kim/, /SubjectPrice for 40 seats/, /\$29 a seat a month/]) assert.match(textOf(card), part, "what is sent and to whom, before Allow");
  const kids = (findAll(card, (v) => hasCls(v, "hold"))[0] as VNode) ? card.children : [];
  assert.ok(kids.length > 0);
  assert.match(textOf(card), /It goes out from your address, once\./);
  assert.deepEqual(findAll(card, (v) => v.tag === "button" && v.attrs?.["hidden"] === undefined).map(textOf), ["Email", "No", "Always allow Assistant to email dana.kim@tidewater.example"], "the rule is offered in the card menu, no wider button");
  const allow = findAll(card, (v) => v.act === "answer")[0] as VNode;
  await room.act("answer", allow.data as Record<string, string>);
  await settle();
  assert.deepEqual(calls.find((c) => c.cap === "tasks.act")?.input, { taskId: "tk_1", action: "approve" });
  assert.equal(q(room, "askc").length, 0, "the card goes once it is answered");
  assert.match(textOf(q(room, "wr-line")[0] as VNode), /Assistant is writing the email/);
});

test("the link of an allowed invitation shows to who pressed, in that chat, until Done", async () => {
  const { client: base } = stub();
  const link = "https://acme.example/join/tok_1";
  const client: LiveClient = {
    ...base,
    call: async (cap, input) => {
      const out = await base.call(cap, input);
      return cap === "tasks.act" ? { task: {}, result: { action: "approve", sent: { link, invite: { email: "ann@example.com" } } } } : out;
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  await room.act("answer", findAll(q(room, "askc")[0] as VNode, (v) => v.act === "answer")[0]!.data as Record<string, string>);
  await settle();
  const card = q(room, "askc")[0] as VNode;
  assert.match(textOf(card), /ann@example\.com is invited/);
  assert.equal(textOf(findAll(card, (v) => v.tag === "code")[0] as VNode), "https://acme.example/v2/join/tok_1");
  assert.deepEqual(invitedViews(room.state.links, "th_other"), [], "another chat does not show it");
  await room.act("invited-done", findAll(card, (v) => v.act === "invited-done")[0]!.data as Record<string, string>);
  assert.equal(q(room, "askc").length, 0, "gone after Done");
  assert.doesNotMatch(textOf(room.tree()), /tok_1/);
});

// The server keeps the waiting mark on the message after the request is decided: only the request itself says it is over.
for (const [what, how] of [["Deny here", "here"], ["decided on another screen", "elsewhere"]] as const) {
  test("the card goes although the message still says waiting: " + what, async () => {
    const { client, calls } = stub(true);
    const clock = createTestClock(NOW);
    const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
    const room = createRoom(ctx, () => {});
    await room.ready;
    await settle();
    assert.equal(q(room, "askc").length, 1);
    if (how === "here") {
      const deny = findAll(q(room, "askc")[0] as VNode, (v) => v.act === "answer")[1] as VNode;
      await room.act("answer", deny.data as Record<string, string>);
      assert.deepEqual(calls.find((c) => c.cap === "tasks.act")?.input, { taskId: "tk_1", action: "reject" });
    } else {
      await client.call("tasks.act", {});
    }
    await settle();
    assert.equal(q(room, "askc").length, 0);
  });
}

test("an agent message that only parked has no empty bubble, a quiet status line is a line", () => {
  const base = { messageId: "m", threadSeq: 1, author: { kind: "agent" as const, id: "a" }, kind: "agent" as const, body: "", createdAt: 1, depth: 0, attachments: [], reactions: [], pinned: false };
  const park = { type: "turn_status", v: 1, id: "b", traceId: "t", data: { state: "waiting", taskId: "tk" } };
  assert.deepEqual(messagesOf({ ...base, blocks: [park] }).map((m) => m.k), ["ask"]);
  const note = { type: "turn_status", v: 1, id: "b2", traceId: "t", data: { state: "note", text: "Stopped by you" } };
  assert.deepEqual(messagesOf({ ...base, blocks: [note] }).map((m) => m.k), ["line"]);
  assert.deepEqual(messagesOf({ ...base, body: "Hi", blocks: [] }).map((m) => m.k), ["m"]);
  assert.equal(hasCls({ tag: "x", cls: "a b", children: [] }, "b"), true);
});

test("the held send shows who gets it and what it says before Allow, in the sample too", async () => {
  const { room } = await boot();
  await room.act("thread", { id: "replies" });
  await settle();
  const card = q(room, "askc")[0] as VNode;
  const t = textOf(card);
  assert.match(t, /Let Mira email dana\.kim@tidewater\.example\?/);
  assert.match(t, /Todana\.kim@tidewater\.example|ToDana Kim/);
  assert.match(t, /SubjectRe: price for 40 seats/);
  assert.match(t, /\$29 a seat a month/);
  const kinds = card.children.map((c) => (typeof c === "string" ? "" : (c.cls ?? c.tag)));
  assert.ok(findAll(card, (v) => hasCls(v, "hold")).length === 1, "the details are on the card");
  assert.ok(kinds.indexOf("bd") >= 0 && kinds.indexOf("bd") < kinds.indexOf("prb"), "the details come before the buttons");
});

function holdStub(cap: string, input: Record<string, unknown>, files?: { text: string }): LiveClient {
  const base = stub().client;
  return {
    ...base,
    call: (c, i) => {
      if (c === "tasks.get") return Promise.resolve({ task: { id: "tk_1", title: "T", blocks: [{ type: "approval", data: { cap, act: "x", input } }], actions: [] } });
      if (c === "files.read") return files ? Promise.resolve(files) : Promise.reject(new Error("no file"));
      return base.call(c, i);
    },
  };
}

async function cardOf(client: LiveClient): Promise<string> {
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  return textOf(q(room, "askc")[0] as VNode);
}

test("an edit shows the lines that change, a page read shows the whole address", async () => {
  const edit = await cardOf(holdStub("files.write", { fileId: "f1", content: { text: "one\ntwo changed\nthree" } }, { text: "one\ntwo\nthree" }));
  assert.match(edit, /−two/);
  assert.match(edit, /\+two changed/);
  assert.doesNotMatch(edit, /\+one|−one/, "unchanged lines are left out");
  const url = "https://tidewater.example/pricing/seats?utm=" + "x".repeat(150);
  const page = await cardOf(holdStub("computers.chrome.read", { url }));
  assert.match(page, /Let Assistant read a web page on tidewater\.example\?/);
  assert.ok(page.includes(url), "the whole address");
});

test("a hold that cannot be read still asks, and says what it is", async () => {
  const text = await cardOf(holdStub("tasks.unknown_thing", { note: "hello" }));
  assert.match(text, /Let Assistant [^?]+\?/);
});

test("a held use of a key says which key goes to which host, a held outside tool says which app and action, a held install says what gets installed", async () => {
  const sampleKey = await boot();
  await sampleKey.room.act("thread", { id: "followup" });
  await settle();
  const key = textOf(q(sampleKey.room, "askc")[0] as VNode);
  assert.match(key, /Let Mira send #Instantly \(Instantly API key\) to api\.instantly\.ai\?/);
  assert.match(key, /KeyInstantly#Instantly|Key.*#Instantly \(Instantly API key\)/);
  assert.match(key, /Sent toapi\.instantly\.ai/);
  // the server cannot say which key: the card still names the host from the request, and says the key cannot be seen
  const unseen = await cardOf(holdStub("automations.try_read", { path: "/v1/ping", domains: ["api.notely.com"], vaultItemId: "vi_x" }));
  assert.match(unseen, /Let Assistant send a key you cannot see to api\.notely\.com\?/);
  const outside = await cardOf(holdStub("engine.mcp.call", { server: "composio", tool: "SLACK_send_message", input: { channel: "#sales", text: "Prices are up" } }));
  assert.match(outside, /Let Assistant send message in Slack\?/i);
  assert.match(outside, /Channel#sales/);
  assert.match(outside, /Runs through/);
  const wipe = await cardOf(holdStub("engine.mcp.call", { server: "composio", tool: "CRM_update", input: { record: "REC1", notes: "", owner: null } }));
  assert.match(wipe, /Notesempty/);
  assert.match(wipe, /Ownerempty/);
  const install = await cardOf(holdStub("install.apply", { for: "space", card: { name: "Check a list", kind: "skill", summary: "Checks addresses before a send", commit: "abcdef0123", needs: { domains: ["api.findymail.com"], vaultKeys: ["#Findymail"] } } }));
  assert.match(install, /Let Assistant install Check a list/);
  for (const part of [/Whatcheck a list|WhatCheck a list \(a skill\)/i, /Network: api\.findymail\.com\. Vault: #Findymail\./, /Pinned toabcdef0/, /ForEveryone in the Space/]) assert.match(install, part);
});

test("the header never shows an id: a chat with no title is named by its agent, an author the room has no name for reads as a plain word", async () => {
  const base = stub().client;
  const client: LiveClient = {
    ...base,
    call: (cap, input) => {
      if (cap === "threads.list")
        return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", starter: "usr_d087e8860505eb7cac", agents: [{ agentId: "agt_asst", mode: "lead" }], members: [], createdAt: NOW, listed: true, planMode: false }] });
      if (cap === "chat.messages.list")
        return Promise.resolve({ messages: [{ messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_ffffffffffff" }, kind: "text", body: "Hello", blocks: [], createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false }], hasMore: false });
      return base.call(cap, input);
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const head = textOf(q(room, "rm-head")[0] as VNode);
  assert.equal(textOf(q(room, "rm-proj")[0] as VNode), "Assistant");
  assert.doesNotMatch(textOf(room.tree()), /usr_|agt_/);
  assert.doesNotMatch(head, /usr_|agt_/);
  const said: string[] = [];
  walk(room.tree(), (v) => said.push(...Object.entries(v.attrs ?? {}).filter(([k]) => /^(title|aria-label|placeholder|alt)$/.test(k)).map(([, x]) => x), ...(v.draw && v.draw.kind === "face" ? [v.draw.name ?? ""] : [])));
  assert.doesNotMatch(said.join(" | "), /usr_|agt_/, "no id in a title, a label or a face's name either");
});

test("the message about a drafted goal carries the goal it opens; one about a started goal does not", () => {
  const row = (kind: string) => ({ messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "Goal drafted", createdAt: 1, blocks: [{ type: "goal", v: 1, id: "b", traceId: "t", data: { kind, goalId: "gol_1" } }] }) as unknown as Parameters<typeof messagesOf>[0];
  const goalOf = (kind: string) => messagesOf(row(kind)).map((m) => (m.k === "m" ? m.goal : undefined));
  assert.deepEqual(goalOf("draft"), ["gol_1"]);
  assert.deepEqual(goalOf("done"), [undefined]);
});
