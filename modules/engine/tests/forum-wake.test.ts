// A Forum post starts the agents it tells once each, for the person it was written for, and agents that only answer each other come to rest.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { ensure } from "../projections.ts";
import { MAX_AN_HOUR, noteFor, wakeForPost } from "../forum-wake.ts";
import type { Told } from "../forum-wake.ts";
import { hold, startHeldWaits, waitChat } from "../handlers/wait-ended.ts";
import { bindHeldNotes, takeHeldNotes } from "../held-notes.ts";

const DEX = "agt_dex";
const MIRA = "agt_mira";
const DANA = "usr_dana";
const person = (rootId: string, agents: string[]): Told => ({ by: { kind: "person", id: DANA }, person: DANA, rootId, projectId: "prj_roof", agents });
const agent = (by: string, rootId: string, agents: string[], threadId = `thr_${by}`): Told => ({ by: { kind: "agent", id: by }, person: DANA, rootId, projectId: "prj_roof", threadId, agents });
const refuse = (code: string): never => {
  throw Object.assign(new Error(code), { error: { code } });
};

function world() {
  const h = harness();
  ensure(h.ctx.db);
  bindHeldNotes(h.ctx.db, () => h.ctx.now());
  const woken: string[] = [];
  const queued: Array<Record<string, unknown>> = [];
  const asked: string[] = [];
  const s = { paused: false, closed: false, usable: true, outside: false, down: "", dies: false, chats: 0 };
  const host = {
    call: async (cap: string, input: unknown, as?: string): Promise<unknown> => {
      const i = input as Record<string, string>;
      asked.push(`${cap} ${as ?? "server"}`);
      if (s.down === i["agentId"]) throw new Error("the server is busy");
      if (cap === "agents.outside.usable") return { usable: s.usable };
      if (cap === "agents.outside.enqueue") {
        if (!s.outside) return { queued: false };
        queued.push(i);
        return { queued: true, outside: true };
      }
      if (cap === "threads.start") {
        s.chats++;
        return { thread: { threadId: `thr_${(input as { agentIds: string[] }).agentIds[0]}` } };
      }
      if (cap === "threads.get") return s.closed ? refuse("permission.denied") : { thread: { agents: [{ agentId: i["threadId"]!.slice(4) }] } };
      if (cap === "agents.status") return { status: s.paused ? "paused" : "idle" };
      throw new Error(`unexpected ${cap}`);
    },
  };
  const engine = {
    engage() {},
    wake(_t: string, agentId: string, o: { from: string }) {
      if (s.dies) throw new Error("the server stopped");
      woken.push(`${agentId} for ${o.from}`);
      return 1;
    },
  } as unknown as Parameters<typeof wakeForPost>[1];
  const chat = waitChat(host, async () => undefined);
  const post = (id: string, t: Told) => wakeForPost(h.ctx, engine, host, chat, id, t);
  return { h, s, woken, queued, asked, post, resume: () => startHeldWaits(h.ctx, engine, chat, DEX) };
}

test("a post told twice starts each agent once, with one note", async () => {
  const w = world();
  await w.post("pst_1", person("pst_1", [DEX, MIRA]));
  await w.post("pst_1", person("pst_1", [DEX, MIRA]));
  assert.deepEqual(w.woken, [`${DEX} for ${DANA}`, `${MIRA} for ${DANA}`]);
  assert.deepEqual(takeHeldNotes(`thr_${DEX}`, DEX, DANA), [noteFor("pst_1")]);
});

test("a second post uses the same chat", async () => {
  const w = world();
  await w.post("pst_1", person("pst_1", [DEX]));
  await w.post("pst_2", person("pst_2", [DEX]));
  assert.equal(w.s.chats, 1);
  assert.equal(w.woken.length, 2);
});

test("the server stops halfway: nothing is left behind, and the next try starts it with one note", async () => {
  const w = world();
  w.s.dies = true;
  await assert.rejects(w.post("pst_1", person("pst_1", [DEX])), /server stopped/);
  assert.deepEqual(takeHeldNotes(`thr_${DEX}`, DEX, DANA), []);
  w.s.dies = false;
  await w.post("pst_1", person("pst_1", [DEX]));
  assert.equal(w.woken.length, 1);
  assert.equal(takeHeldNotes(`thr_${DEX}`, DEX, DANA).length, 1);
});

test("one agent that cannot be started keeps nobody else waiting, and only it is tried again", async () => {
  const w = world();
  w.s.down = DEX;
  await assert.rejects(w.post("pst_1", person("pst_1", [DEX, MIRA])), /busy/);
  assert.deepEqual(w.woken, [`${MIRA} for ${DANA}`]);
  w.s.down = "";
  await w.post("pst_1", person("pst_1", [DEX, MIRA]));
  assert.deepEqual(w.woken, [`${MIRA} for ${DANA}`, `${DEX} for ${DANA}`]);
});

test("a paused agent starts once when it is turned on again, with every post it missed", async () => {
  const w = world();
  w.s.paused = true;
  await w.post("pst_1", person("pst_1", [DEX]));
  await w.post("pst_2", person("pst_2", [DEX]));
  await w.post("pst_2", person("pst_2", [DEX]));
  assert.deepEqual(w.woken, []);
  w.s.paused = false;
  await w.resume();
  assert.equal(w.woken.length, 1);
  assert.deepEqual(takeHeldNotes(`thr_${DEX}`, DEX, DANA), [noteFor("pst_1"), noteFor("pst_2")]);
});

test("whoever lost the right to give a paused agent work starts nobody when it is turned on again; a wait of its own still ends", async () => {
  const w = world();
  w.s.paused = true;
  await w.post("pst_1", person("pst_1", [DEX]));
  w.s.usable = false;
  w.s.paused = false;
  await w.resume();
  assert.deepEqual(w.woken, []);
  assert.deepEqual(takeHeldNotes(`thr_${DEX}`, DEX, DANA), []);
  // given back later: the old post does not come up again
  w.s.usable = true;
  await w.resume();
  assert.deepEqual(w.woken, []);

  const both = world();
  both.s.paused = true;
  await both.post("pst_1", person("pst_1", [DEX]));
  hold(both.h.ctx, { threadId: `thr_${DEX}`, agentId: DEX, personId: DANA }, "run_1", "Your wait is over.");
  both.s.usable = false;
  both.s.paused = false;
  await both.resume();
  assert.equal(both.woken.length, 1);
  assert.deepEqual(takeHeldNotes(`thr_${DEX}`, DEX, DANA), ["Your wait is over."]);
});

test("a person who may no longer give it work, or lost the chat, starts nobody; it is asked as that person", async () => {
  for (const lost of ["usable", "closed"] as const) {
    const w = world();
    w.s[lost] = lost === "closed";
    await w.post("pst_1", person("pst_1", [DEX]));
    assert.deepEqual(w.woken, [], lost);
    assert.ok(w.asked.includes(`agents.outside.usable ${DANA}`));
  }
});

test("an agent that runs outside Vyre gets the post in its queue, once, and no chat", async () => {
  const w = world();
  w.s.outside = true;
  await w.post("pst_1", person("pst_1", [DEX]));
  await w.post("pst_1", person("pst_1", [DEX]));
  assert.equal(w.queued.length, 1);
  assert.deepEqual([w.queued[0]!["postId"], w.queued[0]!["asker"]], ["pst_1", DANA]);
  assert.equal(w.s.chats, 0);
  assert.deepEqual(w.woken, []);
});

test("two agents that answer each other stop after three rounds, and a person's word starts it again", async () => {
  const w = world();
  await w.post("pst_1", person("pst_1", [DEX]));
  for (let i = 2; i < 12; i++) await w.post(`pst_${i}`, i % 2 ? agent(MIRA, "pst_1", [DEX]) : agent(DEX, "pst_1", [MIRA]));
  assert.equal(w.woken.length, 4);
  // the person writes without naming anybody
  await w.post("pst_20", person("pst_1", []));
  await w.post("pst_21", agent(DEX, "pst_1", [MIRA], "thr_other"));
  assert.equal(w.woken.length, 5);
});

test("a new post each time does not get around the three rounds", async () => {
  const w = world();
  await w.post("pst_1", person("pst_1", [DEX]));
  // each writes only when it was started
  for (let i = 2; i < 12 && w.woken.length === i - 1; i++) await w.post(`pst_${i}`, i % 2 ? agent(MIRA, `pst_${i}`, [DEX]) : agent(DEX, `pst_${i}`, [MIRA]));
  assert.equal(w.woken.length, 4);
});

test("other agents start one agent at most six times an hour in a project; a person still can", async () => {
  const w = world();
  for (let i = 0; i < 10; i++) await w.post(`pst_${i}`, agent(MIRA, `pst_${i}`, [DEX], `thr_work_${i}`));
  assert.equal(w.woken.length, MAX_AN_HOUR);
  await w.post("pst_p", person("pst_p", [DEX]));
  assert.equal(w.woken.length, MAX_AN_HOUR + 1);
});
