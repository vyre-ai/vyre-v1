// A fresh start in the main chat (../fresh.ts): what stands above the line is faded, the line is a space and never words, computer and phone alike.
import assert from "node:assert/strict";
import test from "node:test";
import { viewThread } from "../phone/threads.ts";
import { msgOf } from "../phone/live.ts";
import { layout } from "./model.ts";
import { messagesOf } from "./live.ts";
import type { Message } from "./queries.ts";
import { boot } from "./test-boot.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { listView } from "./view.ts";

type Row = Parameters<typeof messagesOf>[0];
const row = (id: string, kind: string, body: string, who = "person"): Row => ({ messageId: id, kind, body, author: { id: who === "person" ? "usr_1" : who, kind: who }, createdAt: 1, threadSeq: 1 }) as Row;
const read = (): Message[] => [row("a", "text", "the old talk"), row("f", "system", "Fresh context", "system"), row("b", "text", "Hi")].flatMap(messagesOf).map((m, i) => ({ ...m, day: i === 0 ? "Yesterday" : "Today" }) as Message);

test("only a line of Vyre's own starts fresh, not the same words typed by a person", () => {
  const typed = messagesOf(row("t", "text", "Fresh context"))[0]!;
  assert.equal(typed.k, "m");
  const line = read()[1]!;
  assert.ok(line.k === "note" && line.fresh);
});

test("the day is said under the line, by the first new message", () => {
  const l = layout({ messages: read() });
  assert.deepEqual(l.map((e) => (e.kind === "day" ? e.label : e.kind === "item" ? e.msg.id : e.kind)), ["Yesterday", "a", "f", "Today", "b"]);
});

test("on the computer what stands above the line is faded and the line shows no words", async () => {
  const { room } = await boot();
  room.state.view = { ...room.state.view!, messages: read(), since: undefined } as never;
  const tree = listView(room.state);
  const part = (cls: string): string => textOf(findAll(tree, (v) => hasCls(v, cls))[0] as VNode);
  assert.match(part("fr-old"), /the old talk/);
  assert.doesNotMatch(part("fr-old"), /Hi/);
  assert.match(part("fr-now"), /Hi/);
  assert.doesNotMatch(textOf(tree), /Fresh context/);
});

test("on the phone the same", () => {
  const thread = { id: "t", n: "Mila", who: [], st: "active" };
  const html = viewThread({ project: { id: "c", n: "" }, thread, messages: read().map(msgOf) } as never, {}, "");
  const [old, now] = html.split("class=\"fr-now\"");
  assert.match(old!, /class="fr-old".*the old talk.*class="fr-gap"/s);
  assert.match(now!, />Hi</);
  assert.doesNotMatch(html, /Fresh context/);
});

test("the older talk stands under the name it had, computer and phone, without the line's own words", async () => {
  const named = [row("a", "text", "the old talk"), row("f", "system", "Fresh context. Above: Repairing the printer", "system"), row("b", "text", "Hi")].flatMap(messagesOf).map((m) => ({ ...m, day: "Today" }) as Message);
  const { room } = await boot();
  room.state.view = { ...room.state.view!, messages: named, since: undefined } as never;
  const tree = listView(room.state);
  const old = textOf(findAll(tree, (v) => hasCls(v, "fr-old"))[0] as VNode);
  assert.match(old, /Repairing the printer.*the old talk/);
  assert.doesNotMatch(textOf(tree), /Fresh context|Above:/);
  const thread = { id: "t", n: "Mila", who: [], st: "active" };
  const html = viewThread({ project: { id: "c", n: "" }, thread, messages: named.map(msgOf) } as never, {}, "");
  assert.match(html, /class="fr-old">.*class="fr-name">Repairing the printer<.*the old talk.*class="fr-gap"/s);
  assert.doesNotMatch(html, /Fresh context|Above:/);
});
