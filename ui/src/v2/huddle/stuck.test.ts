// A huddle on a slow or refusing server: the person still gets a call, and is never shown an id.
import test from "node:test";
import assert from "node:assert/strict";
import { createEars } from "./ears.ts";
import { createModel } from "./model.ts";
import { sampleData } from "./sample.ts";
import { text } from "./testkit.ts";

const ME = "usr_AAAA1111", BOT = "agt_BBBB2222";
const ROOM = { huddleId: "hud_CCCC3333", threadId: "thr_DDDD4444", state: "live", parties: [
  { who: ME, kind: "person", muted: false, speaking: false, state: "in" },
  { who: BOT, kind: "agent", muted: false, speaking: false, state: "in" },
] };

async function join(answer: (q: string) => Promise<unknown>) {
  const data = sampleData();
  const asked: string[] = [];
  const get = data.get;
  data.get = (async (q: string, i?: unknown) => { asked.push(q); return ["session.me", "voices.list", "huddle.people"].includes(q) ? answer(q) : get(q as never, i as never); }) as typeof data.get;
  data.act = (async (a: string) => (a === "huddle.join" ? { huddle: ROOM } : a === "huddle.now" ? { huddle: null } : { ok: true })) as typeof data.act;
  data.watch = ((q: string) => { asked.push(q); return () => undefined; }) as typeof data.watch;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: (fn) => { queueMicrotask(fn); } }, { view: "huddle", id: "thr_DDDD4444" });
  await m.ready;
  const room = await m.joinLive();
  return { m, room, asked };
}

test("names that never come back do not stop the join, and no id is put on screen", async () => {
  const p = await join(() => new Promise(() => undefined));
  assert.equal(p.room?.huddleId, "hud_CCCC3333");
  const seen = text(p.m.html());
  assert.doesNotMatch(seen, /(usr|agt)_/);
  assert.match(seen, /Someone/);
});

test("names that are refused leave the call standing, and no id is put on screen", async () => {
  const p = await join(async () => { throw new Error("refused"); });
  assert.ok(p.room);
  assert.doesNotMatch(text(p.m.html()), /(usr|agt)_/);
});

test("a chat's huddle does not ask for a call transcript it has none of", async () => {
  const p = await join(async (q) => (q === "session.me" ? { id: ME } : q === "voices.list" ? { agents: [{ id: BOT, name: "Assistant" }] } : []));
  const seen = text(p.m.html());
  assert.match(seen, /You/);
  assert.match(seen, /Assistant/);
  assert.ok(!p.asked.includes("huddle.lines"));
});

test("with no voice key the call says agents can not hear you, with the way out", async () => {
  const p = await join(async (q) => (q === "session.me" ? { id: ME } : q === "voices.list" ? { agents: [] } : []));
  assert.doesNotMatch(text(p.m.html()), /voice key/);
  p.m.state.voiceless = { connect: true };
  assert.match(text(p.m.html()), /Agents can not hear you without a voice key\. Connect voice/);
  assert.match(p.m.html(), /data-ha="connect"/);
  p.m.state.voiceless = { connect: false };
  assert.match(text(p.m.html()), /An admin can add one in Console, Voice\./);
  assert.doesNotMatch(p.m.html(), /data-ha="connect"/);
});

test("a missing voice key is told apart from the other reasons nobody hears you", async () => {
  let asked = 0;
  const said: string[] = [];
  createEars({
    session: async () => { throw new Error("Talk needs a key.", { cause: { details: { reason: "no_key" } } }); },
    openMic: async () => ({ stop: () => undefined }),
    openSocket: () => { throw new Error("no socket without a session"); },
    online: () => true, now: () => 0, later: () => undefined, shell: "web",
    said: () => undefined, interrupting: () => undefined, deaf: (l) => said.push(l), needsKey: () => { asked++; }, ended: () => undefined,
  });
  await new Promise((done) => setImmediate(done));
  assert.equal(asked, 1);
  assert.deepEqual(said, []);
});

test("an agent face in the call is marked for the face colours, so it is not drawn black", async () => {
  const p = await join(async (q) => (q === "session.me" ? { id: ME } : q === "voices.list" ? { agents: [] } : []));
  assert.match(p.m.html(), /<span class="vf v2-faces" data-agent="agt_BBBB2222"/);
});
