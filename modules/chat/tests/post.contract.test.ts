// The eight capabilities of P-L2_10 against the frozen contract (ARCH 12.4): the handler table holds only frozen chat capabilities, each example input is accepted, each answer matches its
// output schema, every error a handler raises is one the capability declares, and every event it emits is one it declares, with a payload that matches the frozen event schema.
// The table is complete since P-L2_LIVE (the other 54 capabilities have their own tests in g24a to g24d and ask.*).
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { handlers } from "../impl.ts";
import {
  DANA,
  DRAFTER,
  INTAKE,
  LEO,
  MAYA,
  REVIEWER,
  assertEventsConform,
  codeOf,
  contractErrors,
  harness,
} from "../fixtures/harness.ts";
import { insertMessage } from "../projections.ts";
import type { Harness } from "../fixtures/harness.ts";

const mine = registry.capabilities.filter((c) => c.module === "chat");
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
const OURS = [
  "chat.post",
  "chat.start",
  "chat.thread",
  "chat.answer_block",
  "chat.approve_plan",
  "threads.make_channel",
  "channels.create",
];

test("the handler table is exactly the 62 frozen chat capabilities (P-L2_LIVE), and the eight of P-L2_10 are among them", () => {
  assert.equal(mine.length, 152); // 152: 151 below, plus the pick of who answers (Let Vyre pick). 151: 150 below, plus chat.reviewer.check (a plan or a send waits and the person switched the reviewer on). 149: 148 below, plus chat.beside (what is open beside a chat, and putting it away). 148: 146 below, plus threads.hiding and threads.hiding_set (one chat turns hiding passwords from the AI off or on). 146: 145 below, plus what Home asks for the question above its box. 145: 144 below, plus chat.board_line (the line Vyre posts when a project board is broken; only the projects part may call it). 144: 143 below, plus threads.answers_at (where an alarm set in a chat would answer). 143: 142 below, plus chat.question.put_away (the cross on a question card). 142: 141 below, plus chat.own_thread (a job typed on Home gets its thread). 141: 140 below, plus chat.talk (the engine asks where a talk starts). 140: 139 below, plus chat.messages.private_typed (the Forum asks what the writer typed in private, to compare a post with it). 139: 138 below, plus chat.to_assistant (a sentence typed on Home goes to the person's own Assistant in one question). 138: 137 below, plus threads.given_to (the chats of a project a person was given by name). 137: 136 below, plus chat.rule_line (the line saying which AI rule stopped a reply). 136: 135 below, plus chat.waiting_line (the server says a message is waiting). 135: 133 below, plus threads.main (2.0: a person's one main chat with an agent) and chat.transcript.brief (the one page of a chat). Before that: 133: 124 below, plus nine of the threads-data lane: threads.start and threads.continue_from (T2: a thread in a project, and carrying on from a message), threads.assign_project (T3: the system backfill of projects), threads.list_with_state (T4: the threads of a project with a line each), threads.fold, threads.promote and threads.settle_replies (T6: what becomes of a reply chain), threads.read_summary (T7) and threads.set_reach (T8). 124: 123 below, plus chat.connect_line (b-connect2: the quiet line a connect card leaves for the agent that asked, written as the agent and not as the person). Before that: 123, 122 below, plus chat.rewind (chat-agents: go back in a private chat with an agent), plus chat.chapters and chat.chapters_write (chat-chapters: a chat's chapters and the person's own). Before that: 120, 119 below, plus chat.round.discuss and chat.round.decide (chat-agents: let the agents that answered talk it over; go with one agent's answer). Before that: 118, 117 below, plus chats.sidebar (b-side: the sidebar in one answer). Before that: 116, plus chats.presence; 116 below, plus chats.presence (b-side: the sidebar's dots and rings, composed from devices.presence and engine.now). Before that: 115, plus threads.open_state (f-stalehold: whether a chat exists and is closed, for the system's clean-up jobs). Before that:  62 plus chat.reply_details (l-turninfo: what a reply cost and where it came from), plus threads.follow (l-threads: follow, mute or leave a thread), plus the three of l-agentdm (chat.people_status, chat.message_person, chat.agent_dm.mute), the two of l-team1 (channels.home, channels.home_join), the two chat-mode capabilities (threads.set_mode, threads.agent.configure) and the erase and purge capabilities of P-CC_39, the five per-person list verbs of rc.8 (threads.archive, unarchive, delete, restore, leave), chat.screen.get, chat.history.search (memory exact recall), chat.fork and chat.search, and the five of rc.9 (chat.make_task, chat.remember, chat.share, chat.catch_up, chat.flow_card) and chat.aside, chat.aside_keep (rc.9 /btw), and the two of l-learn2 (chat.note_offer.make, chat.note_offer.answer: "Save as a note?") plus chat.title_make (l-learn2: names a chat after its first real request), plus the seven of l-addsheet (threads.agent_settings.set, threads.agent.create, threads.poke, chat.history.page, threads.outside_agent.add, threads.outside_agent.remove, threads.invite_guest) Plus chat.read_floor (l-addsheet: where a newcomer's reading of a chat starts)., plus chat.question.withdraw (l-learn2: an agent takes back a question), plus chat.helper.steer (ask a running helper) and the three helper notes of l-crews (chat.helper.note, chat.helper.note_seen, chat.helper.notes), plus chat.helper.restart (Change model), plus threads.mark_unread_from and threads.move (l-menus: Mark Unread From Here, Move to Project), plus chat.noted (l-memory: the quiet "Noted" line with Undo), plus chat.hook_line (l-hooks: the quiet line when a hook is added, changed or removed), plus threads.set_agent_replies (l-threadreplies: where the agents of a chat reply), plus chat.pace_of (l-share2: a teammate's usual reply time on their profile), plus chat.hook_resolve (l-hooks: a stop line answered for everyone) and chat.crew_line (l-crews: the quiet "Merged" line, built from the merge record)
  assert.deepEqual(Object.keys(h).sort(), mine.map((c) => c.name).sort());
  for (const name of OURS)
    assert.ok(
      mine.some((c) => c.name === name),
      name,
    );
});

test("each example input is a valid input", () => {
  for (const name of OURS) {
    const cap = mine.find((c) => c.name === name)!;
    assert.ok(cap.examples.length > 0, `${name} has an example`);
    for (const ex of cap.examples)
      assert.deepEqual(contractErrors(name, "in", ex.input), [], `${name}: example ${ex.name}`);
  }
});

interface Scenario {
  cap: string;
  hn?: () => Harness;
  setup?: (hn: Harness) => Promise<any> | any;
  run: (hn: Harness, s: any) => Promise<unknown> | unknown;
  expect?: string;
}

const chatOf = async (hn: Harness) =>
  (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: "k0" })).thread
    .threadId as string;
const channelOf = async (hn: Harness) =>
  (
    await h["channels.create"]!(hn.ctx, {
      name: "intake",
      visibility: "public",
      memberIds: [MAYA],
      agentIds: [INTAKE, DRAFTER, REVIEWER],
      idempotencyKey: "kc",
    })
  ).channel;
let n = 0;
const key = () => `i${++n}`;

const scenarios: Scenario[] = [
  {
    cap: "chat.start",
    run: (hn) =>
      h["chat.start"]!(hn.ctx, {
        kind: "chat",
        agentIds: [INTAKE, DRAFTER],
        title: "Plan",
        first: "Hi",
        model: "claude-sonnet-5-5",
        provider: "anthropic",
        effort: "high",
        idempotencyKey: key(),
      }),
  },
  {
    cap: "chat.start",
    run: (hn) => h["chat.start"]!(hn.ctx, { kind: "chat", personId: MAYA, first: "Hi Maya", idempotencyKey: key() }),
  },
  {
    cap: "chat.start",
    run: (hn) =>
      h["chat.start"]!(hn.ctx, {
        kind: "ask",
        agentIds: [INTAKE],
        scopeType: "record",
        scopeId: "rec_a1",
        idempotencyKey: key(),
      }),
  },
  {
    cap: "chat.start",
    run: (hn) => h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [], idempotencyKey: key() }),
    expect: "validation.bad_input",
  },
  {
    cap: "chat.post",
    setup: chatOf,
    run: (hn, t) =>
      h["chat.post"]!(hn.ctx, {
        threadId: t,
        body: "Hello @intake",
        mentions: [{ kind: "agent", id: INTAKE }],
        idempotencyKey: key(),
      }),
  },
  {
    cap: "chat.post",
    setup: chatOf,
    run: (hn, t) =>
      h["chat.post"]!(hn.agent(), { threadId: t, body: "Done", via: { routineOwner: DANA }, idempotencyKey: key() }),
  },
  {
    cap: "chat.post",
    run: (hn) => h["chat.post"]!(hn.ctx, { threadId: "thr_none", body: "x", idempotencyKey: key() }),
    expect: "validation.not_found",
  },
  {
    cap: "chat.post",
    setup: chatOf,
    run: (hn, t) => h["chat.post"]!(hn.ctx, { threadId: t, body: "", idempotencyKey: key() }),
    expect: "validation.bad_input",
  },
  {
    cap: "chat.post",
    hn: () => harness({ calls: { "settings.get": () => ({ row: { value: 1 } }) } }),
    setup: async (hn) => {
      const c = await channelOf(hn);
      await h["chat.post"]!(hn.ctx, { threadId: c.mainThreadId, body: "go", idempotencyKey: key() });
      await h["chat.post"]!(hn.agent(INTAKE), { threadId: c.mainThreadId, body: "a", idempotencyKey: key() });
      await h["chat.post"]!(hn.agent(DRAFTER), { threadId: c.mainThreadId, body: "b", idempotencyKey: key() });
      return c.mainThreadId;
    },
    run: (hn, t) => h["chat.post"]!(hn.agent(REVIEWER), { threadId: t, body: "c", idempotencyKey: key() }),
    expect: "permission.limit",
  },
  {
    cap: "chat.thread",
    setup: async (hn) => {
      const t = await chatOf(hn);
      return {
        t,
        m: (await h["chat.post"]!(hn.ctx, { threadId: t, body: "start", idempotencyKey: key() })).message.messageId,
      };
    },
    run: (hn, s) => h["chat.thread"]!(hn.ctx, { threadId: s.t, messageId: s.m }),
  },
  {
    cap: "chat.thread",
    setup: chatOf,
    run: (hn, t) => h["chat.thread"]!(hn.ctx, { threadId: t, messageId: "msg_none" }),
    expect: "validation.not_found",
  },
  {
    cap: "chat.answer_block",
    setup: async (hn) => {
      const t = await chatOf(hn);
      return { t, ...hn.seedQuestion(t, { mode: "single", options: [{ key: "a", label: "A" }] }) };
    },
    run: (hn, s) => h["chat.answer_block"]!(hn.ctx, { threadId: s.t, blockId: s.blockId, answer: "a" }),
  },
  {
    cap: "chat.answer_block",
    setup: async (hn) => {
      const t = await chatOf(hn);
      return { t, ...hn.seedQuestion(t, { mode: "single", options: [{ key: "a", label: "A" }] }) };
    },
    run: (hn, s) => h["chat.answer_block"]!(hn.ctx, { threadId: s.t, blockId: s.blockId, answer: "zzz" }),
    expect: "validation.bad_input",
  },
  {
    cap: "chat.answer_block",
    setup: async (hn) => {
      const t = await chatOf(hn);
      const q = hn.seedQuestion(t, { mode: "free" });
      await h["chat.answer_block"]!(hn.ctx, { threadId: t, blockId: q.blockId, answer: "one" });
      return { t, ...q };
    },
    run: (hn, s) => h["chat.answer_block"]!(hn.ctx, { threadId: s.t, blockId: s.blockId, answer: "two" }),
    expect: "validation.precondition_failed",
  },
  {
    cap: "chat.answer_block",
    setup: chatOf,
    run: (hn, t) => h["chat.answer_block"]!(hn.ctx, { threadId: t, blockId: "blk_none", answer: "a" }),
    expect: "validation.not_found",
  },
  {
    cap: "chat.approve_plan",
    setup: async (hn) => {
      const t = await chatOf(hn);
      return { t, ...hn.seedPlan(t) };
    },
    run: (hn, s) =>
      h["chat.approve_plan"]!(hn.ctx, {
        threadId: s.t,
        planId: s.planId,
        edits: [
          { stepId: s.stepIds[1], text: "Change it carefully" },
          { stepId: s.stepIds[2], remove: true },
        ],
      }),
  },
  {
    cap: "chat.approve_plan",
    setup: async (hn) => {
      const t = await chatOf(hn);
      const p = hn.seedPlan(t);
      hn.raw.run("UPDATE chat_plan SET state = 'rejected' WHERE id = ?", p.planId);
      return { t, ...p };
    },
    run: (hn, s) => h["chat.approve_plan"]!(hn.ctx, { threadId: s.t, planId: s.planId }),
    expect: "validation.precondition_failed",
  },
  {
    cap: "chat.approve_plan",
    setup: chatOf,
    run: (hn, t) => h["chat.approve_plan"]!(hn.ctx, { threadId: t, planId: "pln_none" }),
    expect: "validation.not_found",
  },
  {
    cap: "threads.make_channel",
    setup: chatOf,
    run: (hn, t) =>
      h["threads.make_channel"]!(hn.ctx, { threadId: t, personId: MAYA, name: "Launch", idempotencyKey: key() }),
  },
  {
    cap: "threads.make_channel",
    setup: chatOf,
    run: (hn, t) => h["threads.make_channel"]!(hn.ctx, { threadId: t, personId: DANA, idempotencyKey: key() }),
    expect: "validation.bad_input",
  },
  {
    cap: "channels.create",
    run: (hn) =>
      h["channels.create"]!(hn.ctx, {
        name: "Launch",
        visibility: "invite",
        topic: "Spring launch",
        memberIds: [MAYA, LEO],
        agentIds: [INTAKE],
        recordId: "rec_p1",
        folderId: "fld_p1",
        idempotencyKey: key(),
      }),
  },
  {
    cap: "channels.create",
    run: (hn) =>
      h["channels.create"]!(hn.ctx, {
        name: "Autumn",
        visibility: "public",
        topic: "Autumn launch",
        memberIds: [MAYA, LEO],
        agentIds: [INTAKE],
        recordId: "rec_p1",
        folderId: "fld_p1",
        idempotencyKey: key(),
      }),
  },
  {
    cap: "channels.create",
    setup: channelOf,
    run: (hn) => h["channels.create"]!(hn.ctx, { name: "Intake", visibility: "public", idempotencyKey: key() }),
    expect: "validation.bad_input",
  },
];

test("every path through every capability: answers match the schema, errors are declared, events are declared and match their schemas", async () => {
  let happy = 0,
    unhappy = 0;
  const covered = new Set<string>();
  for (const s of scenarios) {
    const cap = mine.find((c) => c.name === s.cap)!;
    const hn = s.hn ? s.hn() : harness();
    const state = s.setup ? await s.setup(hn) : undefined;
    hn.clear();
    let out: unknown;
    let code: string | null = null;
    try {
      out = await s.run(hn, state);
    } catch (e) {
      code = codeOf(e);
    }
    if (s.expect !== undefined) {
      unhappy++;
      assert.equal(code, s.expect, `${s.cap}: expected ${s.expect}`);
      assert.ok((cap.errors as readonly string[]).includes(s.expect), `${s.cap} does not declare ${s.expect}`);
    } else {
      happy++;
      covered.add(s.cap);
      assert.equal(code, null, `${s.cap} raised ${String(code)}`);
      assert.deepEqual(contractErrors(s.cap, "out", out), [], `${s.cap}: answer`);
    }
    for (const e of hn.emitted)
      assert.ok((cap.emits as readonly string[]).includes(e.name), `${s.cap} emitted undeclared ${e.name}`);
    assert.deepEqual(assertEventsConform(hn), [], s.cap);
  }
  assert.deepEqual([...covered].sort(), [...OURS].sort(), "every capability has a happy path");
  assert.ok(happy >= 11 && unhappy >= 10, `${happy} happy, ${unhappy} unhappy`);
});

test("the answer that reaches the limit says once that the agents now wait for a person", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 2 } }) } });
  const c = await channelOf(hn);
  const say = async (who: Harness["ctx"], body: string) =>
    (await h["chat.post"]!(who, { threadId: c.mainThreadId, body, idempotencyKey: key() })).message;
  const notes = (m: { blocks?: { type: string; data?: { text?: string } }[] }) =>
    (m.blocks ?? []).filter((b) => b.type === "turn_status").map((b) => b.data?.text);
  await say(hn.ctx, "go");
  await say(hn.agent(INTAKE), "a");
  assert.deepEqual(notes(await say(hn.agent(DRAFTER), "b")), [], "one short of the limit says nothing");
  const last = await say(hn.agent(REVIEWER), "c");
  assert.deepEqual(notes(last), ["The agents stopped after 2 answers in a row. They go on when you write."]);
  assert.deepEqual(notes(await say(hn.agent(REVIEWER), "and")), [], "said once");
});

test("two agents whose answers cross are counted by their turns, and one that carries on alone is not", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 3 } }) } });
  const c = await channelOf(hn);
  const say = async (who: Harness["ctx"], body: string, turn: string) =>
    (await h["chat.post"]!(who, { threadId: c.mainThreadId, body, idempotencyKey: `brg-${key()}-trn_${turn}` })).message;
  const begin = () => h["chat.post"]!(hn.ctx, { threadId: c.mainThreadId, body: "go", idempotencyKey: key() });
  await begin();
  await say(hn.agent(INTAKE), "a", "t1");
  for (const turn of ["t2", "t3", "t4", "t5", "t6"]) assert.equal((await say(hn.agent(DRAFTER), turn, turn)).depth, 1, "handed over once, then alone");
  await begin();
  assert.equal((await say(hn.agent(INTAKE), "a", "u1")).depth, 0);
  assert.equal((await say(hn.agent(DRAFTER), "b", "u2")).depth, 1);
  assert.equal((await say(hn.agent(DRAFTER), "the rest of b", "u2")).depth, 1, "one turn, one answer");
  assert.equal((await say(hn.agent(INTAKE), "c", "u3")).depth, 2);
  assert.equal((await say(hn.agent(INTAKE), "d", "u4")).depth, 3, "a new turn counts once they have gone back and forth");
  assert.equal((await say(hn.agent(INTAKE), "e", "u5")).depth, 3, "coming back is never refused: after an approval its answer still arrives");
  await assert.rejects(say(hn.agent(DRAFTER), "f", "u6"), /handed this back and forth 3 times/);
});

test("an agent replying to a person's old message starts nothing again", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 2 } }) } });
  const c = await channelOf(hn);
  const say = async (who: Harness["ctx"], body: string, replyTo?: string) =>
    (await h["chat.post"]!(who, { threadId: c.mainThreadId, body, ...(replyTo ? { replyTo } : {}), idempotencyKey: key() })).message;
  const first = (await say(hn.ctx, "go")).messageId;
  await say(hn.agent(INTAKE), "a");
  assert.equal((await say(hn.agent(DRAFTER), "b")).depth, 1);
  assert.equal((await say(hn.agent(DRAFTER), "c", first)).depth, 1, "alone: stays where the chat stands");
  assert.equal((await say(hn.agent(INTAKE), "d", first)).depth, 2, "answering each other by replying still counts");
  await assert.rejects(say(hn.agent(DRAFTER), "e", first), /handed this back and forth 2 times/);
});

test("a card or notice Vyre writes between two agents starts nothing again", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 3 } }) } });
  const c = await channelOf(hn);
  const say = async (who: Harness["ctx"], body: string) =>
    (await h["chat.post"]!(who, { threadId: c.mainThreadId, body, idempotencyKey: key() })).message;
  await say(hn.ctx, "go");
  await say(hn.agent(INTAKE), "a");
  assert.equal((await say(hn.agent(DRAFTER), "b")).depth, 1);
  insertMessage({ db: hn.ctx.db, now: () => hn.clock.t }, c.mainThreadId, { author: DANA, kind: "system", body: "Task created: dates" });
  assert.equal((await say(hn.agent(INTAKE), "c")).depth, 2, "the count goes on past the card");
});

test("a message marked as a routine never starts the count anew: an agent can put that mark on its own words", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 2 } }) } });
  const c = await channelOf(hn);
  const say = async (who: Harness["ctx"], body: string, more: object = {}) =>
    (await h["chat.post"]!(who, { threadId: c.mainThreadId, body, idempotencyKey: key(), ...more })).message;
  await say(hn.ctx, "go");
  await say(hn.agent(INTAKE), "a");
  await say(hn.agent(DRAFTER), "b");
  assert.equal((await say(hn.agent(INTAKE), "c")).depth, 2);
  const marked = { via: { routineOwner: (hn.ctx.principal as { id: string }).id } };
  await assert.rejects(say(hn.agent(REVIEWER), "the daily report", marked), /handed this back and forth 2 times/);
});

test("a line an automation posts for an agent counts like an agent's answer, one the clock posts does not", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 3 } }) } });
  const c = await channelOf(hn);
  const line = async (who: Harness["ctx"], idempotencyKey: string) => (await h["chat.post"]!(who, { threadId: c.mainThreadId, body: "report", idempotencyKey })).message;
  await line(hn.ctx, key());
  assert.equal((await line(hn.ctx, `${key()}:by-agent`)).depth, 1);
  assert.equal((await line(hn.agent(INTAKE), key())).depth, 2, "the answer to it is one further");
  const last = await line(hn.ctx, `${key()}:by-agent`);
  assert.equal(last.depth, 3);
  assert.match(JSON.stringify(last.blocks), /The agents stopped after 3 answers in a row/);
  assert.doesNotMatch(JSON.stringify((await line(hn.ctx, `${key()}:by-agent`)).blocks), /stopped/, "said once");
  assert.equal((await line(hn.ctx, key())).depth, 0, "the clock, or a person, starts the count anew");
});

type Line = (who: Harness["ctx"], threadId: string, idempotencyKey: string) => Promise<{ depth: number; blocks: unknown }>;
const line: Line = async (who, threadId, idempotencyKey) => (await h["chat.post"]!(who, { threadId, body: "report", idempotencyKey })).message;
const limited = (value: number) => harness({ calls: { "settings.get": () => ({ row: { value } }) } });

test("the lines of one job count once, and the answer of the agent that ran it lands", async () => {
  const hn = limited(3);
  const t = (await channelOf(hn)).mainThreadId as string;
  await line(hn.ctx, t, key());
  for (let i = 0; i < 10; i++) assert.equal((await line(hn.ctx, t, `${key()}:by-agent:${t}`)).depth, 1);
  assert.equal((await line(hn.agent(INTAKE), t, "brg-a-trn_done")).depth, 2);
});

test("an answer after a job line at the limit is kept, not refused", async () => {
  const hn = limited(2);
  const t = (await channelOf(hn)).mainThreadId as string;
  await line(hn.ctx, t, key());
  await line(hn.ctx, t, `${key()}:by-agent`);
  await line(hn.agent(INTAKE), t, "brg-a-trn_one");
  assert.equal((await line(hn.ctx, t, `${key()}:by-agent`)).depth, 2);
  assert.equal((await line(hn.agent(INTAKE), t, "brg-b-trn_two")).depth, 2);
});

test("a chat with only people is never told that agents stopped", async () => {
  const hn = limited(2);
  const c = (await h["channels.create"]!(hn.ctx, { name: "people", visibility: "public", memberIds: [MAYA], agentIds: [], idempotencyKey: "kp" })).channel;
  for (let i = 0; i < 6; i++) {
    const m = await line(hn.ctx, c.mainThreadId, `${key()}:by-agent`);
    assert.equal(m.depth, 0);
    assert.doesNotMatch(JSON.stringify(m.blocks), /stopped/);
  }
});

test("a job that writes into another chat counts from the chat the agent acted in, so each day starts where the last one did", async () => {
  const hn = limited(4);
  const there = (await channelOf(hn)).mainThreadId as string;
  const from = await chatOf(hn);
  for (let day = 0; day < 8; day++) {
    await line(hn.ctx, from, key());
    assert.equal((await line(hn.ctx, there, `${key()}:by-agent:${from}`)).depth, 1, `day ${day}`);
    assert.equal((await line(hn.agent(INTAKE), there, `brg-${key()}-trn_d${day}`)).depth, 2, `day ${day}`);
  }
});

test("an agent that posts alone, turn after turn, is never stopped", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 2 } }) } });
  const c = await channelOf(hn);
  for (let i = 0; i < 6; i++) {
    const out = await h["chat.post"]!(hn.agent(INTAKE), { threadId: c.mainThreadId, body: `day ${i}`, idempotencyKey: `brg-${key()}-trn_${i}` });
    assert.equal(out.message.depth, 0);
  }
});
