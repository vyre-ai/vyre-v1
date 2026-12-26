// Words a person typed are never lost and never land in another chat: a line that drops, another chat opened while something is on its way.
import test from "node:test";
import assert from "node:assert/strict";
import type { SampleData } from "./sample.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Room } from "./room.ts";
import { findAll } from "./vnode.ts";
import { acts, boot, settle } from "./test-boot.ts";

type Get = SurfaceCtx["data"]["get"];
/** Holds back or changes one kind of answer. */
function bend(sample: SampleData, kind: "get" | "act", f: (name: string, input: unknown, go: () => Promise<unknown>) => Promise<unknown>): void {
  const was = sample.data[kind].bind(sample.data) as Get;
  sample.data[kind] = ((n: string, i: unknown) => f(n, i, () => was(n as never, i as never) as Promise<unknown>)) as never;
}
const threadOf = (i: unknown): string => (i as { thread?: string }).thread ?? "";
const down = (): Promise<never> => Promise.reject(Object.assign(new Error("line down"), { code: "network" }));
const open = async (room: Room, id: string): Promise<void> => {
  await room.act("thread", { id });
  await settle();
};

async function waits(): Promise<{ room: Room; sample: SampleData; id: string }> {
  const { room, sample } = await boot();
  await open(room, "replies");
  room.input("field", "and check the prices");
  await room.act("send");
  await settle();
  return { room, sample, id: (acts(room, "queued-edit")[0]!.data as { id: string }).id };
}

test("Edit on a waiting message gives the words back when the line drops right after", async () => {
  const { room, sample, id } = await waits();
  let cut = false;
  bend(sample, "act", (n, _i, go) => go().then((r) => ((cut ||= n === "room.unsay"), r)));
  bend(sample, "get", (n, _i, go) => (cut && n === "room.thread" ? down() : go()));
  await room.act("queued-edit", { id });
  assert.equal(room.state.draft, "and check the prices");
});

test("Edit on a waiting message, and another chat opened at once: the words are in the box of their own chat", async () => {
  const { room, sample, id } = await waits();
  let free = (): void => {};
  bend(sample, "act", (n, _i, go) => (n === "room.unsay" ? new Promise<void>((r) => (free = r)).then(go) : go()));
  const pressed = room.act("queued-edit", { id });
  await settle();
  await open(room, "list");
  free();
  await pressed;
  assert.equal(room.state.draft, "");
  await open(room, "replies");
  assert.equal(room.state.draft, "and check the prices");
});

for (const [when, typed, want] of [
  ["before what was typed since", "next", "/btw how many? next"],
  ["once, when nothing was typed since", "", "/btw how many?"],
] as const)
  test(`a side question that did not go out comes back ${when}`, async () => {
    const { room, sample } = await boot();
    let fail = (): void => {};
    bend(sample, "act", (n, _i, go) => (n === "room.aside.ask" ? new Promise((_r, no) => (fail = () => no(new Error("line down")))) : go()));
    room.input("field", "/btw how many?");
    const sent = room.act("send");
    await settle();
    room.input("field", typed);
    fail();
    await sent;
    assert.equal(room.state.draft, want);
  });

test("a side question that did not go out is in its own chat when another was opened meanwhile", async () => {
  const { room, sample } = await boot();
  let fail = (): void => {};
  bend(sample, "act", (n, _i, go) => (n === "room.aside.ask" ? new Promise((_r, no) => (fail = () => no(new Error("line down")))) : go()));
  room.input("field", "/btw how many?");
  const sent = room.act("send");
  await settle();
  await open(room, "list");
  fail();
  await sent;
  assert.equal(room.state.draft, "");
  await open(room, "v3");
  assert.equal(room.state.draft, "/btw how many?");
});

/** What the "What should it keep?" box shows in the chat that is open. */
async function keepBox(room: Room): Promise<{ value: string; type(words: string): void }> {
  if (room.state.pop !== "model") await room.act("pop", { kind: "model" });
  const box = findAll(room.tree(), (v) => v.attrs?.["id"] === "rm-keep")[0]!;
  return { value: String(box.attrs?.["value"] ?? ""), type: (words) => void room.input(`own:${box.data!["own"]}`, words) };
}
const full = async (): Promise<{ room: Room; sample: SampleData; acted: unknown[] }> => {
  const acted: unknown[] = [];
  const { room, sample } = await boot();
  bend(sample, "get", (n, _i, go) => (n === "room.full" ? Promise.resolve({ pct: 82 }) : go()));
  bend(sample, "act", (n, i, go) => (n === "room.compact" ? (acted.push(i), Promise.resolve({ ok: true })) : go()));
  await open(room, "list");
  await open(room, "v3");
  return { room, sample, acted };
};

test("what Compact should keep stays with the chat it was written about", async () => {
  const { room, acted } = await full();
  (await keepBox(room)).type("the lease questions");
  await open(room, "list");
  assert.equal((await keepBox(room)).value, "", "it is not shown under another chat");
  await room.act("compact");
  await settle();
  assert.equal((acted[0] as { keep?: string }).keep, undefined, "nor sent with it");
  await open(room, "v3");
  assert.equal((await keepBox(room)).value, "the lease questions");
});

test("a Compact that finishes after another chat was opened leaves what is typed there", async () => {
  const { room, sample } = await full();
  let free = (): void => {};
  bend(sample, "act", (n, _i, go) => (n === "room.compact" ? new Promise<void>((r) => (free = r)).then(go) : go()));
  const pressed = room.act("compact");
  await settle();
  await open(room, "list");
  (await keepBox(room)).type("the dates");
  free();
  await pressed;
  await settle();
  assert.equal((await keepBox(room)).value, "the dates");
});

test("an answer that comes back after another chat was opened does not put the old chat's messages under its name", async () => {
  const { room, sample } = await boot();
  let free = (): void => {};
  let hold = true;
  bend(sample, "get", (n, i, go) => (hold && n === "room.thread" && threadOf(i) === "v3" ? new Promise<void>((r) => (free = r)).then(go) : go()));
  const pressed = room.act("retry", { turn: "t" });
  await settle();
  await open(room, "list");
  hold = false;
  free();
  await pressed;
  await settle();
  assert.equal(room.state.view?.thread.id, "list");
});

test("Edit that could not take the old message out says so in its own chat only", async () => {
  const { room, sample, id } = await waits();
  let fail = (): void => {};
  bend(sample, "act", (n, _i, go) => (n === "room.unsay" ? new Promise((_r, no) => (fail = () => no(new Error("line down")))) : go()));
  const pressed = room.act("queued-edit", { id });
  await settle();
  await open(room, "list");
  fail();
  await pressed;
  assert.equal(room.state.notice ?? "", "");
});

test("words added to what Compact should keep while it runs are still there afterwards", async () => {
  const { room, sample } = await full();
  let free = (): void => {};
  bend(sample, "act", (n, _i, go) => (n === "room.compact" ? new Promise<void>((r) => (free = r)).then(go) : go()));
  (await keepBox(room)).type("the dates");
  const pressed = room.act("compact");
  await settle();
  (await keepBox(room)).type("the dates and the prices");
  free();
  await pressed;
  await settle();
  assert.equal((await keepBox(room)).value, "the dates and the prices");
});
