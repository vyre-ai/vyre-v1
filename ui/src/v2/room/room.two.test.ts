// Two agents at work in one chat: each has its own place and its own Stop, and a waiting message names who reads it.
import test from "node:test";
import assert from "node:assert/strict";
import { maps } from "./live.ts";
import { boot, q, acts, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import type { LiveNow } from "./queries.ts";

const TWO: LiveNow = { by: "sage", text: "Sage is writing", also: [{ by: "mira", text: "Mira is writing" }] };

async function both() {
  const got = await boot();
  await got.room.act("thread", { id: "replies" });
  await settle();
  got.room.state.view!.live = structuredClone(TWO);
  return got;
}

const stops = (room: Awaited<ReturnType<typeof boot>>["room"]) => acts(room, "work-stop");
/** Unfolds the line and every row, where each one's Stop stands. */
async function unfold(room: Awaited<ReturnType<typeof boot>>["room"]) {
  for (const row of acts(room, "row-unfold")) if (row.attrs?.["aria-expanded"] === "false") await room.act("row-unfold", row.data as Record<string, string>);
}

test("both are shown, and Stop on one asks only for that one; the box's Stop asks for all", async () => {
  const { room, sample } = await both();
  await unfold(room);
  assert.equal(q(room, "wr-line").length, 1);
  assert.equal(q(room, "wr-item").length, 1);
  assert.deepEqual(stops(room).map((v) => [v.data?.["agent"], v.attrs?.["aria-label"]]), [["sage", "Stop Sage"], ["mira", "Stop Mira"]]);
  await room.act("work-stop", { agent: "mira" });
  await settle();
  assert.deepEqual(sample.log.filter((l) => l.a === "room.stop").map((l) => (l.input as { agent?: string }).agent), ["mira"]);
  await room.act("stop");
  assert.equal((sample.log.filter((l) => l.a === "room.stop").at(-1)?.input as { agent?: string }).agent, undefined);
});

test("one agent at work is stopped from the box alone, and a guest has no Stop on any line", async () => {
  const { room } = await both();
  room.state.view!.live = { by: "sage", text: "Sage is writing" };
  await unfold(room);
  assert.equal(acts(room, "stop").length, 1);
  assert.equal(stops(room).length, 0);
  room.state.view!.live = structuredClone(TWO);
  await unfold(room);
  room.state.guest = true;
  assert.equal(stops(room).length, 0);
});

test("a waiting message says who it was written to, not who happens to work first", async () => {
  const { room } = await both();
  room.input("field", "make it blue instead");
  await room.act("send");
  await settle();
  const v = room.state.view!;
  v.live = structuredClone(TWO);
  const mine = v.messages.at(-1);
  assert.ok(mine?.k === "m");
  mine.calls = ["mira"];
  assert.match(textOf(q(room, "rm-waits")[0]!), /^Mira reads this next/);
  mine.calls = ["sage", "mira"];
  assert.match(textOf(q(room, "rm-waits")[0]!), /^Sage and Mira read this next/);
});

test("on a real Space the agent goes along with the stop only when one is named, and what waits for it is kept", () => {
  const stop = maps.act!["room.stop"] as unknown as { cap: string; input(i: unknown): unknown };
  assert.equal(stop.cap, "engine.stop");
  assert.deepEqual(stop.input({ thread: "th_1" }), { threadId: "th_1" });
  assert.deepEqual(stop.input({ thread: "th_1", agent: "agt_a" }), { threadId: "th_1", agentId: "agt_a", keepWaiting: true });
});

/** "make it blue instead" sent while `at` work, naming `calls`; `said` puts an answer of that agent under it. */
async function sentWhile(at: LiveNow, calls: string[]) {
  const got = await both();
  const v = () => got.room.state.view!;
  v().live = structuredClone(at);
  got.room.input("field", "make it blue instead");
  await got.room.act("send");
  await settle();
  const keep = (live: LiveNow): void => {
    v().live = structuredClone(live);
    const mine = v().messages.find((m) => m.k === "m" && m.text === "make it blue instead");
    assert.ok(mine?.k === "m");
    mine.calls = calls;
  };
  keep(at);
  const said = (by: string): void => void v().messages.push({ k: "m", id: "m-" + by, day: "Today", at: "now", by, text: "Half an answer" });
  const line = (): string => q(got.room, "rm-waits").map((x) => textOf(x)).join("|").replace(/ next.*/, "");
  return { ...got, keep, said, line };
}

test("an answer of the other agent does not take the waiting line away; one of its own reader does", async () => {
  const r = await sentWhile(TWO, ["mira"]);
  r.said("sage");
  assert.equal(r.line(), "Mira reads this");
  assert.equal(acts(r.room, "queued-now").length + acts(r.room, "queued-edit").length, 2);
  r.said("mira");
  assert.equal(r.line(), "");
});

test("a message for both waits for the one that has not read it", async () => {
  const r = await sentWhile(TWO, ["sage", "mira"]);
  r.said("sage");
  assert.equal(r.line(), "Mira reads this");
});

test("a message that names nobody waits for the chat's own agent, and never moves to the other one", async () => {
  const r = await sentWhile(TWO, []);
  r.room.state.composer!.lead = "sage";
  r.said("mira");
  assert.equal(r.line(), "Sage reads this");
  r.said("sage");
  r.keep({ by: "mira", text: "Mira is writing" });
  assert.equal(r.line(), "");
});

test("an agent that was free when it was asked starts at once: nothing waits for it", async () => {
  const r = await sentWhile({ by: "sage", text: "Sage is writing" }, ["mira"]);
  assert.equal(r.line(), "");
});

test("a message that names nobody, with the main agent free and another at work: the main agent starts at once, so nothing waits", async () => {
  const r = await sentWhile({ by: "mira", text: "Mira is writing" }, []);
  r.room.state.composer!.lead = "sage";
  assert.equal(r.line(), "");
  assert.equal(acts(r.room, "queued-now").length + acts(r.room, "queued-edit").length, 0);
});

test("after Stop on an agent it reads what waited, so the line goes; a refused Stop leaves it", async () => {
  const r = await sentWhile(TWO, ["mira"]);
  await r.room.act("stop", { agent: "sage" });
  await settle();
  r.keep(TWO);
  assert.equal(r.line(), "Mira reads this");
  const act = r.sample.data.act.bind(r.sample.data);
  r.sample.data.act = ((a: string, i: unknown) => (a === "room.stop" ? Promise.reject(new Error("line down")) : act(a as never, i as never))) as typeof r.sample.data.act;
  await r.room.act("stop", { agent: "mira" });
  await settle();
  assert.equal(r.line(), "Mira reads this");
  r.sample.data.act = act;
  await r.room.act("stop", { agent: "mira" });
  await settle();
  r.keep(TWO);
  assert.equal(r.line(), "");
});
