// The composer, the thread menu, new threads, and outside text, on the sample provider.
import test from "node:test";
import assert from "node:assert/strict";
import { composerShowsName, groupThreads, pickInitial, rowOrder } from "./model.ts";
import { createSampleData } from "./sample.ts";
import type { ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";
import { safeHref } from "../esc.ts";
import { findAll, h, hasCls, linkify, materialize, safeColor, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { boot, q, settle } from "./test-boot.ts";
import { wrote } from "./brain-maps.ts";

/* ---- the composer ---- */
test("the composer: the lead's face, a placeholder that names them, icon controls with labels, send", async () => {
  const { room } = await boot();
  const comp = q(room, "rm-comp")[0] as VNode;
  assert.equal((q(room, "lead")[0] as VNode).attrs?.["title"], "Mira", "the face says who answers");
  const field = findAll(comp, (v) => v.tag === "textarea")[0] as VNode;
  assert.equal(field.attrs?.["placeholder"], "Message Mira");
  assert.equal(room.hint(), "Message Mira");
  const buttons = findAll(comp, (v) => v.tag === "button");
  for (const b of buttons) {
    assert.ok(b.attrs?.["aria-label"], "every button has a label");
    assert.equal(b.attrs?.["title"], b.attrs?.["aria-label"]);
  }
  assert.deepEqual(buttons.map((b) => b.attrs?.["aria-label"]), ["Add files", "Model: Claude Opus 5.6, Claude Work, High effort", "Send"]);
});

test("the face stays at every width; the name is in the placeholder", async () => {
  const { room } = await boot();
  assert.equal(composerShowsName(900), true);
  assert.equal(composerShowsName(420), false);
  room.setWidth(420);
  assert.equal(textOf(q(room, "lead")[0] as VNode), "M", "only the face");
  assert.equal(room.hint(), "Message Mira");
});

test("send posts with the chosen model and account, clears the draft, and an empty draft sends nothing", async () => {
  const { room, sample } = await boot();
  await room.act("pop", { kind: "ai" });
  assert.equal(q(room, "rm-pop").length, 1);
  await room.act("ai-open", { id: "openai" });
  await room.act("choose", { kind: "ai", id: "openai/gpt-5", account: "openai" });
  assert.equal(q(room, "rm-pop").length, 0);
  await room.act("send");
  assert.equal(sample.log.filter((l) => l.a === "room.send").length, 0, "empty draft");
  room.input("field", "  Go ahead with the second wave too  ");
  await room.act("send");
  const sent = sample.log.filter((l) => l.a === "room.send");
  assert.equal(sent.length, 1);
  const { key, ...said } = sent[0]?.input as { key: string };
  assert.match(key, /^[0-9a-f]{32}$/, "the server can tell a second try from a new message");
  assert.deepEqual(said, { thread: "v3", text: "Go ahead with the second wave too", model: "openai/gpt-5", account: "openai" });
  assert.equal(room.state.draft, "");
  await settle();
  assert.match(textOf(room.tree()), /Go ahead with the second wave too/);
});

test("in a project nobody leads, the box names the agent that will answer, and does not call it the lead", async () => {
  const { room } = await boot();
  const st = room.state;
  const mira = st.composer!.lead;
  st.project = { id: "prj_1", name: "Book 10 demo calls", main: null, lead: "", team: [mira], files: null };
  st.head = { ...st.head!, solo: false };
  st.composer = { ...st.composer!, lead: "", agent: mira };
  const said = q(room, "lead")[0] as VNode;
  assert.equal(said.attrs?.["title"], "Mira");
  assert.equal(q(room, "role").length, 0);
  st.composer = { ...st.composer, agent: "" };
  assert.equal(q(room, "lead").length, 0, "nobody known: nobody named");
});

test("the model menu says the computer the newest answer was written on, and none when it is not known", async () => {
  const { room } = await boot();
  assert.equal(q(room, "rm-runs").length, 0, "no line under the box");
  await room.act("pop", { kind: "ai" });
  await settle();
  const line = () => q(room, "runs").map((n) => textOf(n));
  assert.deepEqual(line(), ["Runs onStudio"]);
  for (const id of Object.keys(room.state.stamps ?? {})) room.state.stamps![id] = { model: "m" };
  assert.deepEqual(line(), ["Runs on"]);
});

test("where an answer ran is kept when its model is not known, and the other way round", async () => {
  const read = (turn: object) => wrote.out!({ turn }, {});
  assert.deepEqual(await read({ model: "", ranOn: [{ kind: "space", name: "the Harbor Co server" }] }), { model: "", on: "the Harbor Co server" });
  assert.deepEqual(await read({ model: "claude-sonnet-4-5", ranOn: [] }), { model: "claude-sonnet-4-5" });
  assert.equal(await read({ model: "", ranOn: [] }), null);
});

test("Enter sends, Shift+Enter does not", async () => {
  const { room, sample } = await boot();
  room.input("field", "hello");
  assert.equal(room.key("field", "Enter", { shift: true }), false);
  assert.equal(room.key("field", "Enter", { composing: true }), false);
  assert.equal(room.key("field", "Enter"), true);
  await settle();
  assert.equal(sample.log.filter((l) => l.a === "room.send").length, 1);
});

test("say and hint: the one composer speaks to the room", async () => {
  const { room, sample } = await boot();
  assert.equal(room.say("   "), false);
  assert.equal(room.say("Send the second wave"), true);
  await settle();
  assert.equal((sample.log.find((l) => l.a === "room.send")?.input as { text: string }).text, "Send the second wave");
});

test("a send that fails gives the draft back", async () => {
  const sample = createSampleData();
  const bad: SurfaceCtx["data"] = { ...sample.data, act: (a, i) => (a === "room.send" ? Promise.resolve({ ok: false }) : sample.data.act(a, i)) };
  const { room } = await boot({ data: bad });
  room.input("field", "keep me");
  await room.act("send");
  assert.equal(room.state.draft, "keep me");
});

test("typing gets the agent ready: once as the words start, not again for a few minutes", async () => {
  const { room, sample, clock } = await boot();
  const warms = () => sample.log.filter((l) => l.a === "room.warm");
  room.input("field", "H");
  room.input("field", "He");
  room.input("field", "");
  room.input("field", "Hi");
  await settle();
  assert.equal(warms().length, 1);
  assert.deepEqual(warms()[0]?.input, { thread: room.state.view?.thread.id });
  clock.advance(5 * 60_000);
  room.input("field", "");
  room.input("field", "Again");
  await settle();
  assert.equal(warms().length, 2);
});

/* ---- the thread menu ---- */
test("the thread menu: a question first, then who is working, Done folded", async () => {
  const { room } = await boot();
  await room.act("menu");
  const m = q(room, "rm-menu")[0] as VNode;
  const heads = findAll(m, (v) => hasCls(v, "rm-sec")).map((v) => textOf(v).replace(/\d+$/, ""));
  assert.deepEqual(heads, ["Done"]);
  const rows = findAll(m, (v) => hasCls(v, "rm-trow"));
  assert.deepEqual(rows.map((r) => r.data?.["id"]), ["v3", "replies", "list", "followup"], "Done is folded away");
  assert.match(textOf(rows[0] as VNode), /Send version 3 to 120 dental clinics\?/, "it says what is asked");
  assert.ok(hasCls(rows[0] as VNode, "needs"));
  assert.match(textOf(rows[2] as VNode), /Sage checking, 61 of 94/);
  assert.equal(findAll(m, (v) => v.act === "thread-new").length, 1, "a plus starts one");
  await room.act("done");
  assert.equal(findAll(q(room, "rm-menu")[0] as VNode, (v) => hasCls(v, "rm-trow")).length, 5);
  assert.match(textOf(q(room, "rm-menu")[0] as VNode), /Done yesterday/);
});

test("type to filter; a match in Done unfolds it", async () => {
  const { room } = await boot();
  await room.act("menu");
  room.input("filter", "bounce");
  assert.deepEqual(findAll(q(room, "rm-menu")[0] as VNode, (v) => hasCls(v, "rm-trow")).map((r) => r.data?.["id"]), ["bounce"]);
  room.input("filter", "zzz");
  assert.match(textOf(q(room, "rm-menu")[0] as VNode), /No thread matches/);
  room.input("filter", "DANA");
  assert.deepEqual(findAll(q(room, "rm-menu")[0] as VNode, (v) => hasCls(v, "rm-trow")).map((r) => r.data?.["id"]), ["replies"]);
});

test("keyboard: arrows move, Enter opens, Escape closes and returns to the thread's name", async () => {
  const { room, actions } = await boot();
  await room.act("menu");
  assert.equal(room.takeFocus(), "filter");
  assert.equal(room.state.menu.sel, "v3");
  assert.equal(room.key("filter", "ArrowDown"), true);
  assert.equal(room.state.menu.sel, "replies");
  for (let i = 0; i < 3; i++) room.key("filter", "ArrowDown");
  assert.equal(room.state.menu.sel, "v3", "wraps");
  room.key("filter", "ArrowUp");
  assert.equal(room.state.menu.sel, "followup");
  assert.equal(room.key("filter", "Escape"), true);
  assert.equal(room.state.menu.open, false);
  assert.equal(room.takeFocus(), "thread");
  await room.act("menu");
  room.key("filter", "ArrowDown");
  room.key("filter", "Enter");
  await settle();
  assert.equal(room.state.view?.thread.id, "replies");
  assert.equal(room.state.menu.open, false);
  assert.equal(room.takeFocus(), "field");
  assert.deepEqual(actions.filter((a) => a.type === "thread").map((a) => a["id"]), ["v3", "replies"]);
  assert.equal(textOf(q(room, "rm-thread")[0] as VNode), "Replies and bookings");
});

test("rows reachable by arrow keys include Done only when it is open", async () => {
  const t = await createSampleData().data.get("room.threads", { project: "calls" });
  const g = groupThreads(t as never, "");
  assert.deepEqual(rowOrder(g, false), ["v3", "replies", "list", "followup"]);
  assert.deepEqual(rowOrder(g, true), ["v3", "replies", "list", "followup", "bounce"]);
});

test("switching threads keeps one conversation on screen and clears 'since' for next time", async () => {
  const { room, sample } = await boot();
  assert.equal(q(room, "since").length, 1);
  await room.act("thread", { id: "list" });
  await settle();
  assert.equal(q(room, "since").length, 0);
  assert.ok(sample.log.some((l) => l.a === "room.seen" && (l.input as { thread: string }).thread === "v3"));
  assert.equal(await sample.data.get("room.last", { project: "calls" }), "list", "the chat you are in is the last one you were in");
});

test("a chat you are looking at is read: it does not wait for you to leave it", async () => {
  const { sample } = await boot();
  await settle();
  assert.deepEqual(sample.log.filter((l) => l.a === "room.seen").map((l) => (l.input as { thread: string }).thread), ["v3"]);
});

test("opening a project: the thread that needs you, else the last one, else the first that is not done", () => {
  const t = (id: string, status: "needs" | "active" | "done") => ({ id, name: id, status, state: "", faces: [], moved: "" });
  assert.equal(pickInitial([t("a", "active"), t("b", "needs")], "a"), "b");
  assert.equal(pickInitial([t("a", "active"), t("b", "active")], "b"), "b");
  assert.equal(pickInitial([t("a", "done"), t("b", "active")], null), "b");
  assert.equal(pickInitial([t("a", "done")], null), "a");
  assert.equal(pickInitial([], null), null);
});

test("a start token opens that thread", async () => {
  const { room } = await boot({ start: ["thread:list"] });
  assert.equal(room.state.view?.thread.id, "list");
});

test("the plus starts a thread; its first message names it; it joins the list", async () => {
  const { room, sample } = await boot();
  await room.act("menu");
  await room.act("thread-new");
  assert.equal(room.state.view?.messages.length, 0);
  assert.equal(room.takeFocus(), "field");
  room.input("field", "Plan the autumn follow-up for clinics that opened but did not reply");
  await room.act("send");
  await settle();
  const names = (await sample.data.get("room.threads", { project: "calls" })) as { name: string }[];
  const name = names[0]?.name as string;
  assert.ok(name.startsWith("Plan the autumn follow-up") && name.endsWith("…") && name.length === 40, "named by code from its first message");
  await settle();
  assert.equal(textOf(q(room, "rm-thread")[0] as VNode), name, "the head is re-read when the thread changes");
});

test("Continue in a new thread: under more on every message, one level only", async () => {
  const { room } = await boot();
  const ids = (room.state.view as ThreadView).messages.filter((m) => m.k === "m").map((m) => m.id);
  assert.ok(ids.length >= 5);
  for (const id of ids) {
    await room.act("msgmenu", { id });
    assert.deepEqual(findAll(room.tree(), (v) => v.act === "continue").map(textOf), ["Continue in a new thread"]);
  }
  await room.act("dismiss");
  assert.equal(q(room, "rm-replies").length, 0, "no replies under a message");
  await room.act("continue", { id: "v3-9" });
  await settle();
  const v = room.state.view as ThreadView;
  assert.equal(v.messages.length, 1);
  assert.equal(v.messages[0]?.k, "ref");
  const ref = q(room, "ref")[0] as VNode;
  assert.match(textOf(ref), /Continued from Version 3 copy: Version 3 is ready/);
  assert.equal(ref.data?.["id"], "v3", "it carries a reference, not the history");
});

/* ---- outside text ---- */
test("text from data is text: markup stays literal, links are made safe", async () => {
  const sample = createSampleData();
  const evil = '<img src=x onerror=alert(1)> <script>alert(2)</script> [x](javascript:alert(3)) javascript:alert(4) https://ok.example/a?b=1. data:text/html,hi';
  const wrapped: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (q2, i) => {
      const r = await sample.data.get(q2, i);
      if (q2 === "room.thread") {
        const v = r as ThreadView;
        const m = v.messages.find((x) => x.k === "m" && x.by === "mira");
        if (m && m.k === "m") m.text = evil;
        const t = v.messages.find((x) => x.k === "note");
        if (t && t.k === "note") t.text = evil;
      }
      return r;
    },
  };
  const { room } = await boot({ data: wrapped });
  const tree = room.tree();
  assert.equal(findAll(tree, (v) => v.tag === "img" || v.tag === "script").length, 0);
  assert.match(textOf(tree), /<img src=x onerror=alert\(1\)> <script>alert\(2\)<\/script>/);
  const links = findAll(tree, (v) => v.tag === "a");
  assert.deepEqual(links.map((a) => a.attrs?.["href"]), ["https://ok.example/a?b=1"]);
  assert.equal(links[0]?.attrs?.["rel"], "noopener noreferrer nofollow");
  assert.deepEqual(linkify("see javascript:alert(1) and data:text/html,x").map((s) => s.t), ["text"]);
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("//evil.example"), null);
  assert.equal(safeColor("url(javascript:1)"), null);
  assert.equal(safeColor("#A8684A"), "#A8684A");
});

test("materialize: data is only ever text nodes, on* and style never pass, unsafe addresses are dropped", () => {
  class N {
    children: unknown[] = [];
    attrs: Record<string, string> = {};
    style = { props: {} as Record<string, string>, setProperty(k: string, v: string) { this.props[k] = v; } };
    tag: string;
    text: string | undefined;
    constructor(tag: string, text?: string) {
      this.tag = tag;
      this.text = text;
    }
    setAttribute(k: string, v: string) { this.attrs[k] = v; }
    appendChild(c: unknown) { this.children.push(c); return c; }
  }
  const doc = { createElement: (t: string) => new N(t), createElementNS: (_: string, t: string) => new N(t), createTextNode: (t: string) => new N("#text", t) } as unknown as Document;
  const tree = h("div", { attrs: { onclick: "x()", ONCLICK: "x()", STYLE: "background:url(x)", SRCDOC: "<b>", HREF: "javascript:1", SRC: "https://t.example/p.gif", formaction: "javascript:1", poster: "x", srcset: "x", ping: "x", background: "x", "data-x": "ok", class2: "ok", viewBox: "0 0 1 1", "ARIA-label": "ok" }, vars: { "--face": "red", "--x": "#fff" }, data: { a: "1", "bad name": "2" } }, h("a", { attrs: { href: "https://ok.example" } }, "<b>hi</b>"));
  const n = materialize(doc, tree) as unknown as N;
  assert.deepEqual(Object.keys(n.attrs).sort(), ["aria-label", "class2", "data-a", "data-x", "src", "viewbox"]);
  assert.deepEqual(n.style.props, { "--x": "#fff" });
  const a = n.children[0] as N;
  assert.equal(a.attrs["href"], "https://ok.example");
  assert.equal((a.children[0] as N).text, "<b>hi</b>");
});

/* ---- two mounts, one engine ---- */
test("two rooms share nothing", async () => {
  const a = await boot();
  const b = await boot();
  await a.room.act("thread", { id: "list" });
  a.room.input("field", "only here");
  assert.equal(b.room.state.view?.thread.id, "v3");
  assert.equal(b.room.state.draft, "");
  assert.notEqual(a.room.state, b.room.state);
});

test("after destroy a room hears nothing", async () => {
  const { room, sample, paints } = await boot();
  room.destroy();
  const n = paints();
  await sample.data.act("room.send", { thread: "v3", text: "late" });
  await settle();
  assert.equal(paints(), n);
});

test("addresses: no credentials, no bidi controls in shown text, and the room never loads an outside picture", async () => {
  assert.equal(safeHref("https://user:pw@evil.example/x"), null);
  assert.equal(safeHref("https://user@evil.example/x"), null);
  assert.deepEqual(linkify("go https://ok.example/‮gpj.exe now"), [{ t: "text", v: "go " }, { t: "link", v: "https://ok.example/gpj.exe", href: "https://ok.example/gpj.exe" }, { t: "text", v: " now" }]);
  assert.deepEqual(linkify("a‮b⁦c⁩d"), [{ t: "text", v: "abcd" }]);
  const sample = createSampleData();
  const wrapped: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (q2, i) => {
      const r = await sample.data.get(q2, i);
      if (q2 === "room.thread") for (const m of (r as ThreadView).messages) if (m.k === "m") for (const b of m.blocks ?? []) if (b.kind === "pictures") b.items[0] = { label: "pixel", src: "https://t.example/p.gif" };
      return r;
    },
  };
  const { room } = await boot({ data: wrapped });
  const pics = q(room, "pics")[0] as VNode;
  assert.match(textOf(pics), /pixel/);
  assert.equal(findAll(room.tree(), (v) => v.tag === "img").length, 0);
});

test("the live line follows the turns stream word by word, and the saved message replaces it at the end", async () => {
  const sample = createSampleData();
  let on: { frame(f: unknown): void } | null = null;
  const streams: string[] = [];
  const data: SurfaceCtx["data"] = { ...sample.data, stream: (name, _input, h) => ((on = h), streams.push(name), { send() {}, close() {} }) };
  const { room } = await boot({ data });
  assert.deepEqual(streams, ["session.turns"]);
  assert.equal(q(room, "live").length, 0);
  const push = (f: object): void => (on as { frame(f: unknown): void }).frame(f);
  push({ type: "start", turnId: "t1", agentId: "mira" });
  assert.match(textOf(q(room, "wr-line")[0] as VNode), /Mira is thinking/);
  push({ type: "text", turnId: "t1", text: "Sending the first", delta: "Sending the first" });
  assert.match(textOf(q(room, "livet")[0] as VNode), /^Sending the first/);
  push({ type: "text", turnId: "t1", text: "Sending the first 40 now", delta: " 40 now" });
  assert.match(textOf(q(room, "livet")[0] as VNode), /^Sending the first 40 now/);
  assert.equal(findAll(room.tree(), (v) => v.act === "stop").length, 1, "the composer offers stop while a turn writes");
  const stops = (): number => sample.log.filter((l) => l.a === "room.stop").length;
  room.input("field", "half a thought");
  assert.equal(room.key("field", "Escape", { repeat: true }), true, "a held key stops once, not again and again");
  assert.equal(stops(), 0);
  assert.equal(room.key("field", "Escape"), true);
  await settle();
  assert.equal(stops(), 1, "Esc stops the work");
  assert.equal(room.state.draft, "half a thought", "and leaves what is in the box");
  // the answer it made is in the chat as read
  const saved = room.state.view?.messages.filter((m) => m.k === "m").at(-1)?.id;
  push({ type: "end", turnId: "t1", messageId: saved });
  await settle();
  assert.equal(q(room, "live").length, 0);
  assert.equal(q(room, "wr-line").length, 0, "the line under the chat goes with the work");
  assert.equal(room.key("field", "Escape"), false, "with nothing running Esc does nothing here");
});
