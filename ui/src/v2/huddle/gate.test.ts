// A voice service that is missing is said before the huddle opens, with one press to add it. No empty room that looks alive.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { sampleData } from "./sample.ts";
import { text } from "./testkit.ts";

const ROOM = { huddleId: "hud_CCCC3333", threadId: "thr_DDDD4444", state: "live", parties: [] };

async function open(voice: Record<string, unknown> | Error, connect = true) {
  const data = sampleData();
  const acted: string[] = [];
  let status = voice;
  let joins = 0, rejoins = 0;
  data.act = (async (a: string) => {
    acted.push(a);
    if (a === "huddle.voice") { if (status instanceof Error) throw status; return status; }
    if (a === "huddle.join") { joins++; return { huddle: ROOM }; }
    return { ok: true };
  }) as typeof data.act;
  data.watch = (() => () => undefined) as typeof data.watch;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: (fn) => { queueMicrotask(fn); }, onRejoin: () => { rejoins++; }, ...(connect ? { canConnect: true } : {}) }, { view: "huddle", id: "thr_DDDD4444" });
  await m.ready;
  const room = await m.joinLive();
  return { m, room, acted, joins: () => joins, rejoins: () => rejoins, set: (v: Record<string, unknown>) => { status = v; } };
}

test("with no voice service no room is made, and the screen says so with one press to connect", async () => {
  const p = await open({ source: "none", speaks: false, mayManage: true });
  assert.equal(p.room, null);
  assert.equal(p.joins(), 0);
  assert.match(text(p.m.html()), /Voice is not connected.*Agents can not hear you or speak without a voice key\./);
  assert.match(p.m.html(), /data-ha="connect"/);
  assert.match(text(p.m.html()), /Join without voice/);
});

test("when agents hear but can not speak, the screen says they answer in writing", async () => {
  const p = await open({ source: "own", speaks: false, mayManage: false });
  assert.equal(p.joins(), 0);
  assert.match(text(p.m.html()), /Agents can not speak yet.*They would answer in writing\. An admin can add an ElevenLabs key in Console, Voice\./);
  assert.doesNotMatch(p.m.html(), /data-ha="connect"/);
});

test("a member with nothing connected can add their own key, and is told what that does not cover", async () => {
  const p = await open({ source: "none", speaks: false, mayManage: false });
  assert.match(p.m.html(), /data-ha="connect"/);
  assert.match(text(p.m.html()), /An admin can add an ElevenLabs key in Console, Voice\./);
});

test("Join without voice opens the room", async () => {
  const p = await open({ source: "none", speaks: false, mayManage: true });
  await p.m.press("voiceless-join", {});
  assert.equal(p.rejoins(), 1);
  assert.ok(await p.m.joinLive());
  assert.equal(p.joins(), 1);
  assert.doesNotMatch(text(p.m.html()), /Voice is not connected/);
});

test("with voice for hearing and speaking the room opens at once", async () => {
  const p = await open({ source: "space", speaks: true, mayManage: false });
  assert.ok(p.room);
  assert.equal(p.joins(), 1);
});

test("a server that can not say does not keep anybody out", async () => {
  const p = await open(new Error("no"));
  assert.ok(p.room);
});

test("a window redrawn while the question is still open asks it again, and does not say a huddle ended", async () => {
  const make = async () => {
    const data = sampleData();
    const acted: string[] = [];
    data.act = (async (a: string) => { acted.push(a); if (a === "huddle.voice") return { source: "none", speaks: false, mayManage: true }; if (a === "huddle.now") return { huddle: null }; return { huddle: ROOM }; }) as typeof data.act;
    data.watch = (() => () => undefined) as typeof data.watch;
    const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: (fn) => { queueMicrotask(fn); }, canConnect: true }, { view: "huddle", id: "thr_REDRAWN" });
    await m.ready;
    return { m, acted };
  };
  const first = await make();
  assert.equal(await first.m.joinLive(), null);
  const again = await make();
  assert.equal(await again.m.joinLive(true), null);
  assert.match(text(again.m.html()), /Voice is not connected/);
  assert.doesNotMatch(text(again.m.html()), /Huddle ended/);
  assert.ok(!again.acted.includes("huddle.join"), "nothing is started without a press");
});
