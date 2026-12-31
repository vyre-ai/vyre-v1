// Lessons (owner approval 3 Nov 2026): a correction makes one lesson, a fact of kind lesson in the person's own layer, kept by the agent; it is recalled on later turns of that agent, shows in the Learned feed and
// can be undone; it stays the person's own, never rides into a chat other people read, and is not kept at all when the switch is off. Sharing goes through memory.promote.
import test from "node:test";
import assert from "node:assert/strict";
import { capture, factsList, pointer, promote } from "../handlers/facts.ts";
import { recordCorrection } from "../handlers/corrections.ts";
import { learned, undo } from "../handlers/lifecycle.ts";
import { correctionOf, groundedIn, lessonText } from "../lessons.ts";
import { assertEventsConform, contractErrors, harness, NOW } from "../fixtures/harness.ts";
import type { Responder } from "../fixtures/harness.ts";

const THREAD = "thr_notes";
const DANA = "usr_dana";
const OMAR = "usr_omar";
const AGENT = "agt_mira";
const ACCOUNT = { ref: "#Dana_OpenRouter", driver: "openrouter", kind: "api_key", payer: DANA };
const person = (id: string) => ({ kind: "person", id });
const agent = { kind: "agent", id: AGENT };
const say = (seq: number, body: string, who: { kind: string; id: string } = person(DANA)) => ({
  messageId: `msg_${seq}`,
  threadSeq: seq,
  author: who,
  body,
});
const models = [
  {
    provider: "openrouter",
    model: "google/gemini-flash-lite",
    allowed: true,
    pricing: { prompt: "0.0000001", completion: "0.0000004" },
  },
];

interface Script {
  messages: ReturnType<typeof say>[];
  members?: string[];
  kind?: string;
  mode?: string;
  answer?: (prompt: string) => string;
}
const seenPrompts: string[] = [];
function chat(s: Script): Record<string, Responder> {
  return {
    "threads.get": () => ({
      thread: {
        kind: s.kind ?? "chat",
        starter: DANA,
        agents: [{ agentId: AGENT, mode: "lead" }],
        members: (s.members ?? [DANA]).map(person),
      },
    }),
    "agents.get": () => ({ agent: { folderId: "fld_mira", ownerId: "usr_boss", captureMode: s.mode ?? "auto" } }),
    "chat.messages.list": (i) => ({
      messages: s.messages.filter((m) => i["after"] === undefined || m.threadSeq > Number(i["after"])),
      hasMore: false,
    }),
    "engine.models.list": () => ({ models }),
    "engine.complete": (i) => {
      seenPrompts.push(String(i["prompt"]));
      return { text: s.answer?.(String(i["prompt"])) ?? '{"ops":[]}', tokensIn: 900, tokensOut: 40 };
    },
  };
}
const turn = (account: Record<string, unknown> | null = ACCOUNT) => ({
  threadId: THREAD,
  reason: "turn" as const,
  agentId: AGENT,
  ...(account ? { account: account as never } : {}),
});
const lessons = (h: ReturnType<typeof harness>) =>
  h.rows("SELECT id, layer, owner_ref, agent_id, kind, status, source_link FROM memory_facts WHERE kind = 'lesson'");

const DRAFT =
  "Hi Sara, I hope your week is going well. I wanted to share how October closed. Revenue came to $48,200 and expenses were $31,400.";

test("the rules: a line that says no, undoes or asks for it another way is a correction; thanks and questions are not", () => {
  assert.deepEqual(correctionOf("No, keep notes to Sara to three lines."), {
    how: "refuse",
    text: "Keep notes to Sara to three lines.",
  });
  assert.equal(correctionOf("Undo that. Ask me before you move a file.")?.how, "reverse");
  assert.equal(correctionOf("Rewrite it with the number first.")?.how, "rewrite");
  assert.deepEqual(correctionOf("Good. But don't send it yet. Show me first."), {
    how: "refuse",
    text: "Don't send it yet. Show me first.",
  });
  // two sentences read as two: the first gets its full stop when the person wrote none, the second its capital
  // the owner's case: two lines of one message, no full stop between them
  assert.deepEqual(correctionOf("Show me your draft text here first\nAnd you are not my automation agent"), {
    how: "refuse",
    text: "Show me your draft text here first. And you are not my automation agent.",
  });
  assert.deepEqual(correctionOf("Don't send it yet! and ask me first"), {
    how: "refuse",
    text: "Don't send it yet! And ask me first.",
  });
  // an order at the end of a new request is about that request, not about the work to come
  assert.equal(correctionOf("For each file search, tell me what you sent and what came back. Do not search again."), null);
  assert.equal(correctionOf("Sum up the terms for me. Keep it under five lines."), null);
  // unless its own words say it holds from now on
  assert.deepEqual(correctionOf("Send me the list. From now on, don't write to clients without me."), {
    how: "refuse",
    text: "From now on, don't write to clients without me.",
  });
  assert.equal(correctionOf("Send me the list. Never write to clients without me.")?.how, "refuse");
  assert.equal(correctionOf("No."), null, "a bare no says nothing to keep");
  assert.equal(correctionOf("Thanks, that works."), null);
  assert.equal(correctionOf("Can you send it today?"), null);
});

test("the rules: an order for the moment is no lesson, also when it stands alone", () => {
  for (const x of [
    "Do not search again.",
    "Don't search again, just tell me.",
    "Stop searching.",
    "Stop it now.",
    "Please don't send it.",
    "Don't do that!",
    "No, not now.",
    "No, skip that one.",
    "Undo that, please.",
    "Not like that. Do not search again.",
    "What did you find? Don't open the file.",
    "Now write to Sara. Keep it short.",
    "Stop, not now.",
    "No, not now, later please.",
    "Wait. Don't send it yet.",
    "Actually never mind, I found it.",
    "Actually, what time is it in Paris?",
    "From now on it is Sara who runs the shop.",
    "In the future we may move to Berlin.",
    "In future years the rent goes up.",
  ])
    assert.equal(correctionOf(x), null, x);
});

test("the rules: a real correction is kept, also behind a remark", () => {
  for (const x of [
    "I read it. Too long, three lines are enough.",
    "Thanks for this, very helpful overall. Don't use bullet points in letters.",
    "The table is hard to read. Too long. Keep it to three lines.",
    "I read it. No, clients get the formal tone.",
    "Hmm. Don't write to clients without asking me.",
    "This reads like a robot. Rewrite it in plain words.",
    "Thanks for the draft you made for Sara. Don't use exclamation marks with clients.",
    "The mail went to the wrong Sara. Don't write to clients without me.",
    "Stop using exclamation marks.",
    "Stop using bullet points",
    "Don't search my private mail",
    "You sent it to Sara. Don't send anything before I have seen it.",
    "Always put the number first.",
    "Please always put the number first.",
    "That is not what I asked for. Always send me the short version.",
    "Next time, ask me first.",
    "I always want the short version.",
    "Do not search again without asking me.",
    "Never do that again.",
    "Don't send it yet. Show me first.",
    "No, keep notes to Sara to three lines.",
  ])
    assert.notEqual(correctionOf(x), null, x);
});

test("the rules: a rule is never kept as its opposite: a no that belongs to the next word stays", () => {
  for (const x of [
    "No emojis please.",
    "No bullet points in letters.",
    "No calls before nine.",
    "No one may write to clients without me.",
  ])
    assert.equal(correctionOf(x)?.text, x);
  assert.doesNotMatch(correctionOf("No-code tools only, never write scripts.")?.text ?? "", /^Code/);
  assert.equal(correctionOf("No, no emojis please.")?.text, "No emojis please.");
  assert.equal(correctionOf("From now on no emojis please.")?.text, "From now on no emojis please.");
  assert.equal(correctionOf("No, use euros.")?.text, "Use euros.");
  assert.equal(correctionOf("No - use euros.")?.text, "Use euros.");
  assert.equal(correctionOf("No don't write to clients without me.")?.text, "Don't write to clients without me.");
});

test("the rules: more of what people write, kept and not kept", () => {
  for (const x of [
    "Not so formal, please.",
    "Not like that. Put the total on top.",
    "Whenever you quote a price, add the tax.",
    "Every time you write to Sara, copy me in.",
    "I read the letter. Please never use bullet points.",
    "Stop the exclamation marks please.",
  ])
    assert.notEqual(correctionOf(x), null, x);
  for (const x of [
    "No need to search.",
    "No, no need to search.",
    "No problem, thanks!",
    "No answer from Sara yet.",
    "Please stop.",
    "Stop the search please.",
    "Don't worry about it.",
    "Never got the mail.",
    "No, tomorrow.",
    "No, the other file.",
    "Always a pleasure, thanks!",
    "Whenever you have time, call Sara.",
  ])
    assert.equal(correctionOf(x), null, x);
});

test("lessonText: the person's own note first; with none, the draft's words, but never from a chat other people read", () => {
  assert.equal(
    lessonText({ how: "refuse", was: "Send the invoice to Dana", note: "ask me first" }, false),
    "Ask me first",
  );
  assert.equal(
    lessonText({ how: "edit", was: "Revenue $51,000, up 7%.", now: "Revenue $51,900, up 8%." }, false),
    null,
    "a corrected figure says nothing about how the person writes",
  );
  assert.equal(
    lessonText({ how: "refuse", was: "Send the invoice to Dana" }, false),
    null,
    "a no without a reason means not now",
  );
  assert.equal(
    lessonText({ how: "edit", was: "Dear Sara,\nThe code is 4471.\nRegards", now: "Hi Sara,\nThe code is 9902.\nCheers" }, true),
    'Open a message with "Hi". Sign off with "Cheers".',
    "how they write, with no name and nothing the mail said",
  );
  assert.equal(
    lessonText({ how: "refuse", was: "Send it", note: "never to clients without me" }, true),
    "Never to clients without me",
  );
});

test("groundedIn: every longer word must already be on the screen", () => {
  assert.equal(groundedIn("Keep notes to Sara short", ["No, keep the notes to Sara short."]), true);
  assert.equal(groundedIn("Sara's salary is private", ["No, keep the notes to Sara short."]), false);
});

test("a correction said in chat makes one lesson, by the rules, in the person's own layer, kept by the agent, with its line", async () => {
  const s: Script = {
    messages: [
      say(1, "Draft the October note for Sara."),
      say(2, DRAFT, agent),
      say(3, "No, keep notes to Sara to three lines, the number first."),
    ],
  };
  const h = harness({ respond: chat(s) });
  const out = await capture(h.ctx, turn(null));
  assert.equal(out.via, "rules");
  const rows = lessons(h);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    [rows[0]!["layer"], rows[0]!["owner_ref"], rows[0]!["agent_id"], rows[0]!["status"]],
    ["person", DANA, AGENT, "current"],
  );
  assert.equal(rows[0]!["source_link"], `/chats/${THREAD}#msg_3`);
  // it reads back as a lesson, with how it was caught, and shows in the Learned feed with Undo
  const list = await factsList(h.ctx, { agentId: AGENT, kind: "lesson" });
  assert.deepEqual(contractErrors("memory.facts.list", "out", list), []);
  assert.equal(list.facts.length, 1);
  assert.equal(list.facts[0]!.text, "Keep notes to Sara to three lines, the number first.");
  assert.deepEqual(list.facts[0]!.lesson, { how: "refuse", used: 0, scope: "you", sent: true });
  const feed = await learned(h.ctx, { threadId: THREAD });
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0]!.fact.kind, "lesson");
  // the same turn again learns nothing new
  assert.equal((await capture(h.ctx, turn(null))).skipped, "nothing_new");
  assert.equal(lessons(h).length, 1);
  assert.deepEqual(assertEventsConform(h), []);
});

test("a line that does not follow the agent's work, a thank you and a question teach nothing", async () => {
  const s: Script = {
    messages: [
      say(1, "No, wait. Is the ledger closed for October yet? I need to know."),
      say(2, DRAFT, agent),
      say(3, "Thanks, that works well for the note to Sara."),
      say(4, "Can you send it to her today, around noon?"),
    ],
  };
  const h = harness({ respond: chat(s) });
  await capture(h.ctx, turn(null));
  assert.equal(lessons(h).length, 0);
});

test("with a model: its lesson op makes the lesson, once, and the rules do not add a second for the same line", async () => {
  const s: Script = {
    messages: [
      say(1, "Draft the October note for Sara."),
      say(2, DRAFT, agent),
      say(3, "No, three lines, number first."),
    ],
    answer: () =>
      JSON.stringify({
        ops: [{ op: "lesson", line: 3, text: "Notes to Sara: three lines, the number first", how: "edit" }],
      }),
  };
  const h = harness({ respond: chat(s) });
  const out = await capture(h.ctx, turn());
  assert.equal(out.via, "model");
  const rows = lessons(h);
  assert.equal(rows.length, 1);
  const f = (await factsList(h.ctx, { kind: "lesson" })).facts[0]!;
  assert.equal(f.text, "Notes to Sara: three lines, the number first");
  assert.equal(f.lesson?.how, "edit");
  assert.ok(seenPrompts.at(-1)!.length > 0);
});

const MOMENT = "For each file search, tell me what you sent and what came back. Do not search again.";
test("an order for the moment leaves no lesson, with a model or without one", async () => {
  const messages = [say(1, "Sum up the supplier terms for me."), say(2, DRAFT, agent), say(3, MOMENT)];
  const read = harness({ respond: chat({ messages }) });
  assert.equal((await capture(read.ctx, turn())).via, "model");
  assert.equal(lessons(read).length, 0);
  const rules = harness({ respond: chat({ messages }) });
  assert.equal((await capture(rules.ctx, turn(null))).via, "rules");
  assert.equal(lessons(rules).length, 0);
});

test("a model that read the line and kept no lesson has the last word: the word rules do not add one behind it", async () => {
  const messages = [say(1, "Sum up the supplier terms."), say(2, DRAFT, agent), say(3, "Don't search again, just tell me.")];
  const h = harness({ respond: chat({ messages }) });
  assert.equal((await capture(h.ctx, turn())).via, "model");
  assert.equal(lessons(h).length, 0);
});

test("the pass is told about lessons only while the switch is on; off, nothing is kept and other learning goes on", async () => {
  const s: Script = {
    messages: [
      say(1, "I prefer short answers."),
      say(2, DRAFT, agent),
      say(3, "No, keep notes to Sara to three lines."),
    ],
  };
  const off = harness({ respond: chat(s), settings: { "memory.lessons": false } });
  const out = await capture(off.ctx, turn(null));
  assert.equal(lessons(off).length, 0);
  assert.equal(out.proposed >= 1, true, "the preference is still learned");
  assert.equal(
    (await recordCorrection(off.ctx, { agentId: AGENT, how: "edit", was: "a", now: "Revenue is up eight percent." }))
      .why,
    "off",
  );
  assert.equal(lessons(off).length, 0);
  const on = harness({ respond: chat(s) });
  await capture(on.ctx, turn(null));
  assert.equal(lessons(on).length, 1);
});

test("the next turn: the lesson comes first in the agent's block whatever the question, once per chat; Undo takes it out", async () => {
  const s: Script = {
    messages: [
      say(1, "Draft the October note for Sara."),
      say(2, DRAFT, agent),
      say(3, "No, keep notes to Sara to three lines, the number first."),
    ],
  };
  const h = harness({ respond: chat(s) });
  await capture(h.ctx, turn(null));
  const id = lessons(h)[0]!["id"] as string;
  const block = await pointer(h.ctx, {
    threadId: "thr_next",
    agentId: AGENT,
    text: "Write up the November close for the board.",
  });
  assert.equal(block.lines.length, 1);
  assert.deepEqual(
    [block.lines[0]!.title, block.lines[0]!.fact, block.lines[0]!.ref],
    ["Lesson", "Keep notes to Sara to three lines, the number first.", id],
  );
  // another agent does not get it
  assert.equal(
    (
      await pointer(h.ctx, {
        threadId: "thr_other",
        agentId: "agt_other",
        text: "Write up the November close for the board.",
      })
    ).lines.length,
    0,
  );
  // Undo: gone from later blocks, in Trash with the reason undone
  await undo(h.ctx, { factId: id });
  assert.equal(
    (
      await pointer(h.ctx, {
        threadId: "thr_after",
        agentId: AGENT,
        text: "Write up the November close for the board.",
      })
    ).lines.length,
    0,
  );
  assert.equal(h.rows("SELECT trash_reason FROM memory_facts WHERE id = ?", id)[0]!["trash_reason"], "undone");
});

test("private: a lesson never reaches a chat other people read, and another person never sees it", async () => {
  const s: Script = {
    messages: [
      say(1, "Draft the October note for Sara."),
      say(2, DRAFT, agent),
      say(3, "No, keep notes to Sara to three lines."),
    ],
  };
  const h = harness({ respond: chat(s) });
  await capture(h.ctx, turn(null));
  const shared: Record<string, Responder> = {
    "threads.get": () => ({
      thread: { kind: "channel", agents: [{ agentId: AGENT, mode: "lead" }], members: [person(DANA), person(OMAR)] },
    }),
  };
  const inShared = harness({ raw: h.raw, clock: h.clock, respond: shared });
  assert.equal(
    (await pointer(inShared.ctx, { threadId: "thr_chan", agentId: AGENT, text: "Write notes to Sara for the board." }))
      .lines.length,
    0,
  );
  const omar = harness({ raw: h.raw, clock: h.clock, principal: person(OMAR) });
  assert.equal((await factsList(omar.ctx, { kind: "lesson" })).facts.length, 0);
  assert.equal(
    (await pointer(omar.ctx, { threadId: "thr_omar", agentId: AGENT, text: "Write notes to Sara for the board." }))
      .lines.length,
    0,
  );
});

test("a correction in a chat other people read: only words already on screen, kept for those who heard it, private to the person", async () => {
  const s: Script = {
    kind: "channel",
    members: [DANA, OMAR],
    messages: [
      say(1, "Draft the note for Sara.", person(OMAR)),
      say(2, DRAFT, agent),
      say(3, "No, keep notes to Sara to three lines."),
    ],
    answer: () =>
      JSON.stringify({
        ops: [
          {
            op: "lesson",
            line: 2,
            text: "Sara earns too little and wants a raise, so mention the budget",
            how: "refuse",
          },
          { op: "lesson", line: 2, text: "Keep notes to Sara to three lines", how: "refuse" },
        ],
      }),
  };
  const h = harness({ respond: chat(s) });
  const outShared = await capture(h.ctx, turn());
  assert.equal(outShared.via, "model");
  // Omar's line is not in the pass, so the person's line is line 2 here
  const rows = lessons(h);
  assert.equal(rows.length, 1, "the lesson with words from nowhere on screen is dropped");
  assert.equal((await factsList(h.ctx, { kind: "lesson" })).facts[0]!.text, "Keep notes to Sara to three lines");
  assert.deepEqual(h.rows("SELECT ref FROM memory_fact_links WHERE kind = 'heard_in'"), [{ ref: THREAD }]);
  assert.equal(rows[0]!["layer"], "person");
  // Omar's words never entered the pass
  assert.equal(seenPrompts.at(-1)!.includes("Draft the note for Sara."), false);
});

test("a correction outside the chat: an edit of a draft makes one lesson, the same edit twice does not make two, and a chat others read needs the person's own note", async () => {
  const h = harness();
  const input = {
    agentId: AGENT,
    how: "edit" as const,
    was: DRAFT,
    now: "Hi Sara,\nRevenue $51,900, up 8%. One invoice open.\nThanks",
    ref: "eml_1:v1",
  };
  const out = await recordCorrection(h.ctx, input);
  assert.equal(out.kept, true);
  assert.deepEqual(contractErrors("memory.corrections.record", "out", out), []);
  assert.equal(out.lesson?.kind, "lesson");
  assert.equal(out.lesson?.lesson?.how, "edit");
  assert.equal((await recordCorrection(h.ctx, input)).why, "duplicate");
  assert.equal(lessons(h).length, 1);
  const shared = harness({
    raw: h.raw,
    clock: h.clock,
    respond: {
      "threads.get": () => ({ thread: { kind: "channel", agents: [], members: [person(DANA), person(OMAR)] } }),
    },
  });
  assert.equal(
    (
      await recordCorrection(shared.ctx, {
        agentId: AGENT,
        how: "edit",
        was: DRAFT,
        now: DRAFT.replace("8%", "9%"),
        threadId: "thr_chan",
        ref: "x",
      })
    ).why,
    "nothing",
  );
  assert.equal(
    (
      await recordCorrection(shared.ctx, {
        agentId: AGENT,
        how: "refuse",
        was: DRAFT,
        note: "never send figures to clients",
        threadId: "thr_chan",
        ref: "y",
      })
    ).kept,
    true,
  );
  // an agent cannot teach itself: the call is as the person who corrected
  const asAgent = harness({ raw: h.raw, clock: h.clock, principal: agent });
  await assert.rejects(() => recordCorrection(asAgent.ctx, input));
  // a chat set not to be remembered teaches nothing
  const quiet = harness({ raw: h.raw, clock: h.clock });
  quiet.db.run(
    "CREATE TABLE IF NOT EXISTS memory_chat_learning (thread_id TEXT PRIMARY KEY, off INTEGER NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL)",
  );
  quiet.db.run("INSERT INTO memory_chat_learning (thread_id, off, by, at) VALUES ('thr_quiet', 1, ?, ?)", DANA, NOW);
  assert.equal(
    (
      await recordCorrection(quiet.ctx, {
        agentId: AGENT,
        how: "refuse",
        was: "Send it to Dana",
        threadId: "thr_quiet",
        ref: "q",
      })
    ).why,
    "forgotten",
  );
});

for (const how of ["refuse", "reverse", "edit"] as const)
  test(`a correction (${how}) from a chat the person cannot open: only their own note is kept, and nothing in the lesson says which chat it was`, async () => {
    // Dana was asked to approve something that came from a private chat Dana is not in
    const h = harness({
      respond: {
        "threads.get": () => {
          throw Object.assign(new Error("not available"), { code: "permission.not_found" });
        },
      },
    });
    const no = { agentId: AGENT, how, was: "Send the offer to Rivera", ...(how === "edit" ? { now: "Send the offer to Lee" } : {}), threadId: "thr_secret" };
    assert.equal((await recordCorrection(h.ctx, { ...no, ref: "hld_1" })).why, "nothing", "words from that chat are not kept");
    const out = await recordCorrection(h.ctx, { ...no, note: "Never send offers without a price", ref: "hld_2" });
    assert.equal(out.kept, true);
    assert.equal(out.lesson?.text, "Never send offers without a price");
    assert.deepEqual(contractErrors("memory.corrections.record", "out", out), []);
    assert.equal(JSON.stringify(out).includes("thr_secret"), false, "not in the answer");
    assert.equal(JSON.stringify(h.emitted).includes("thr_secret"), false, "not in a note");
    for (const table of ["memory_facts", "memory_fact_links", "memory_trail"])
      assert.equal(JSON.stringify(h.rows(`SELECT * FROM ${table}`)).includes("thr_secret"), false, `not in ${table}`);
  });

test("a correction from the person's own chat still links back to it", async () => {
  const h = harness({
    respond: {
      "threads.get": () => ({ thread: { threadId: THREAD, kind: "chat", starter: DANA, agents: [], members: [person(DANA)] } }),
    },
  });
  const out = await recordCorrection(h.ctx, {
    agentId: AGENT,
    how: "refuse",
    note: "Send offers only with a price",
    was: "Send the offer to Rivera",
    threadId: THREAD,
    ref: "hld_3",
  });
  assert.equal(out.kept, true);
  assert.equal(lessons(h)[0]!["source_link"], `/chats/${THREAD}`);
});

test("an undo (how reverse) of what an agent did makes one lesson in the person's layer; made in a chat other people read it keeps nothing", async () => {
  const h = harness();
  const input = {
    agentId: AGENT,
    how: "reverse" as const,
    was: 'deleted the file "Q3 plan.pdf"',
    ref: "reverse:evt_1",
  };
  const out = await recordCorrection(h.ctx, input);
  assert.equal(out.kept, true);
  assert.equal(out.lesson?.lesson?.how, "reverse");
  assert.match(
    out.lesson?.text ?? "",
    /^I undid this, so check with me before you do it again: deleted the file "Q3 plan\.pdf"/,
  );
  assert.equal(
    (await recordCorrection(h.ctx, input)).why,
    "duplicate",
    "one lesson per act however often it is undone",
  );
  const shared = harness({
    raw: h.raw,
    clock: h.clock,
    respond: {
      "threads.get": () => ({ thread: { kind: "channel", agents: [], members: [person(DANA), person(OMAR)] } }),
    },
  });
  assert.equal(
    (await recordCorrection(shared.ctx, { ...input, ref: "reverse:evt_2", threadId: "thr_chan" })).why,
    "nothing",
  );
});

test("sharing a lesson goes through memory.promote: it waits for a person to accept, and says so", async () => {
  const respond: Record<string, Responder> = {
    "agents.get": () => ({ agent: { folderId: "fld_mira", ownerId: "usr_boss" } }),
  };
  const h = harness({ respond, readOnly: ["folder:fld_mira"] });
  const made = await recordCorrection(h.ctx, {
    agentId: AGENT,
    how: "refuse",
    was: "Send the invoice to Dana",
    note: "ask me first",
    ref: "gate_1",
  });
  const id = made.lesson!.factId;
  const out = await promote(h.ctx, { factId: id, toLayer: "agent", agentId: AGENT });
  assert.equal(out.promoted, false);
  assert.equal(
    (await factsList(h.ctx, { kind: "lesson" })).facts.find((f) => f.factId === id)?.lesson?.scope,
    "proposed",
  );
  assert.equal(
    (await factsList(h.ctx, { layer: "agent" })).facts.length,
    0,
    "nothing is shared until a person accepts",
  );
});

test("a lesson is not part of the profile: About you never lists it and it cannot be moved onto it", async () => {
  const h = harness();
  const made = await recordCorrection(h.ctx, {
    agentId: AGENT,
    how: "refuse",
    was: "Send the invoice to Dana",
    note: "ask me first",
    ref: "p1",
  });
  const id = made.lesson!.factId;
  const { profileGet, profileMove } = await import("../handlers/profile.ts");
  const prof = await profileGet(h.ctx, {});
  assert.deepEqual([prof.private.length, prof.public.length], [0, 0]);
  await assert.rejects(() => profileMove(h.ctx, { factId: id, to: "public" }));
});

test("a lesson never joins text of two messages: each line of the person's makes its own lesson", async () => {
  const s: Script = {
    messages: [
      say(1, "Draft the note for Sara."),
      say(2, DRAFT, agent),
      say(3, "Show me your draft text here first"),
      say(4, "And you are not my automation agent"),
    ],
  };
  const h = harness({ respond: chat(s) });
  await capture(h.ctx, turn(null));
  const list = await factsList(h.ctx, { agentId: AGENT, kind: "lesson" });
  assert.deepEqual(
    list.facts.map((f) => f.text),
    ["Show me your draft text here first"],
    "one lesson, from message 3 alone: message 4 does not follow the agent's work, and nothing of it is added",
  );
});

for (const answer of ["Sure, I will remember that.", '{"ops":[{"op":"lesson","line":3,', '{"notes":[]}'])
  test(`an answer of the model nobody can read (${answer}) does not lose the correction: the word rules keep it`, async () => {
    const messages = [
      say(1, "Draft the October note for Sara."),
      say(2, DRAFT, agent),
      say(3, "No, keep notes to Sara to three lines, the number first."),
    ];
    const h = harness({ respond: chat({ messages, answer: () => answer }) });
    assert.equal((await capture(h.ctx, turn())).via, "rules");
    assert.equal(lessons(h).length, 1);
  });

test("a note on a Deny that only says no, or is about this moment, teaches nothing", () => {
  for (const note of [
    "Not allowed.",
    "No reason given",
    "Don't allow",
    "Don\u2019t allow.",
    "Don't send",
    "Change it",
    "Not now",
    "no",
    ".",
    "........",
    "No, not allowed.",
    "No thanks.",
    "Not now, maybe later",
    "Wait until Monday",
    "Maybe tomorrow.",
    "Not today please",
    "Don't send it.",
    "Do not send this again.",
    "That's wrong.",
    "Later please",
    "Not this month",
    "Let's do this next week.",
    "After lunch",
    "Wait a bit",
    "I will do it myself",
    "I'll send the invoice myself.",
    "I already sent it.",
    "Already done",
    "I changed my mind",
    "Wrong person",
    "Wrong client.",
    "Send it on Monday",
    "Do not send it tomorrow",
    "Do not send it on Monday.",
    "Send them on Monday please",
    "Do not send them tomorrow",
    "Do not call them next week",
    "Why do you want to do this?",
    "Why did you not ask me first?",
  ])
    assert.equal(lessonText({ how: "refuse", was: "Send the invoice to Dana", note }, false), null, note);
});

test("a reason on a Deny teaches, without the part that is about this moment", () => {
  for (const [note, kept] of [
    ["Always ask me about prices first", "Always ask me about prices first"],
    ["Not now. Ask me about prices first.", "Ask me about prices first."],
    ["No, never on a Friday", "Never on a Friday"],
    ["Do not mail clients later than 8 pm", "Do not mail clients later than 8 pm"],
    ["Do not call them on Sunday", "Do not call them on Sunday"],
    ["Please don't call them on Sunday", "Please don't call them on Sunday"],
    ["Do not send them after work", "Do not send them after work"],
    ["We send them on Monday", "We send them on Monday"],
    ["Wait for Ana to approve prices", "Wait for Ana to approve prices"],
    ["We only send invoices next month, after the 5th", "We only send invoices next month, after the 5th"],
    ["I will approve prices over 500 myself", "I will approve prices over 500 myself"],
    ["I have said this before: use euros", "I have said this before: use euros"],
    ["Could you ask me first?", "Could you ask me first?"],
    ["Wrong person. Offers go to Ana.", "Offers go to Ana."],
    ["Do not mail this client again", "Do not mail this client again"],
    ["No emojis in mails please", "No emojis in mails please"],
    ["Not without my yes", "Not without my yes"],
  ] as const)
    assert.equal(lessonText({ how: "refuse", was: "Send it", note }, false), kept, note);
});

for (const [name, ops] of [
  ["an empty entry", "[null]"],
  ["entries that are only words", '["Keep notes to three lines"]'],
  ["an entry for no line", '[{"op":"lesson","line":"third","text":"Three lines for Sara."}]'],
] as const)
  test(`an answer of the model with ${name} and nothing usable does not lose the correction`, async () => {
    const messages = [say(1, "Draft the October note for Sara."), say(2, DRAFT, agent), say(3, "No, keep notes to Sara to three lines, the number first.")];
    const h = harness({ respond: chat({ messages, answer: () => `{"ops":${ops}}` }) });
    assert.equal((await capture(h.ctx, turn())).via, "rules");
    assert.equal(lessons(h).length, 1);
  });

test("an empty entry beside a good one is passed over, and the good one is kept", async () => {
  const messages = [say(1, "Draft the October note for Sara."), say(2, DRAFT, agent), say(3, "No, keep notes to Sara to three lines, the number first.")];
  const h = harness({ respond: chat({ messages, answer: () => '{"ops":[null,{"op":"lesson","line":3,"text":"Notes to Sara: three lines.","how":"edit"}]}' }) });
  assert.equal((await capture(h.ctx, turn())).via, "model");
  assert.equal(lessons(h).length, 1);
});

for (const body of ["No, I always want the number first in notes.", "No, remember to put the number first."])
  test(`one correction is kept once, as a lesson: ${body}`, async () => {
    const messages = [say(1, "Draft the October note for Sara."), say(2, DRAFT, agent), say(3, body)];
    const h = harness({ respond: chat({ messages }) });
    await capture(h.ctx, turn(null));
    await capture(h.ctx, { threadId: THREAD, reason: "idle" });
    assert.deepEqual(h.rows("SELECT kind FROM memory_facts").map((r) => r["kind"]), ["lesson"]);
  });

test("what the person says beside a correction is still kept", async () => {
  const messages = [say(1, "Draft the October note for Sara."), say(2, DRAFT, agent), say(3, "No, keep notes to Sara to three lines. Here is some more about how the work goes on our side of the table in general. We decided to close the Hill Road shop.")];
  const h = harness({ respond: chat({ messages }) });
  await capture(h.ctx, turn(null));
  assert.deepEqual(h.rows("SELECT kind FROM memory_facts ORDER BY kind").map((r) => r["kind"]), ["decision", "lesson"]);
});
