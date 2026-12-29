// Chats conversation (P-L9b_04; mapped from apps/app/tests/chats-conv.test.tsx because lane L9b owns only apps/app/src/places/chats/): the page renders from the kept copy in the order spec 3.2 gives; a send is on the page before chat.post answers; while an agent works a plain send
// queues and Interrupt sends it now; the lead and listening agents show their mode marks; streamed text lands once per frame; the last 50 messages open in under 100 ms.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { Composer } from "../../../../../../ui/src/Composer/index.tsx";
import { installComposerForTests } from "../../../../../../ui/src/Composer/Deferred.tsx";
import { Conversation, ConversationLoading } from "./Conversation.tsx";
import { createComposerFill } from "./data.tsx";
import { HoverBar, MessageView } from "./MessageView.tsx";
import * as act from "./actions.ts";
import { otherPeople } from "./model.ts";
import {
  WINDOW,
  beforeCursor,
  byOrder,
  dayLabel,
  faces,
  lastMessages,
  leadOf,
  mentionsIn,
  mergePages,
  pendingMessage,
  queueNote,
  queuedCount,
  respondersFor,
  sendKind,
  stillPending,
  stopLabel,
  swapNeeded,
  timeline,
  whoLine,
  workOf,
  workingAgents,
  bodyBlocks,
  findMatches,
  reportLabel,
  matchLine,
  modelLabel,
  placeholderFor,
  summarizeOpen,
  openVerdict,
  CHAT_OPEN_BUDGET_MS,
} from "./model.ts";
import {
  changeCount,
  editedNote,
  isPlanFile,
  isProposal,
  planFileLine,
  proposalActs,
  proposalData,
} from "./proposal.tsx";
import type { Message, Pending, Thread } from "./model.ts";
import { DIRECTORY, SAMPLE_NOW, createSample } from "./sample.ts";
import type { Sample, Variant } from "./sample.ts";
import { createStreamStore } from "../../../../../../ui/src/stream/index.ts";

installComposerForTests(Composer);

const clean = (s: string): string =>
  s.replaceAll("<!-- -->", "").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const html = (s: Sample): string => clean(renderToStaticMarkup(<Conversation data={s.data} />));
const has = (s: string, n: string): boolean => s.includes(n);
const at = (s: string, n: string): number => {
  const i = s.indexOf(n);
  assert.ok(i >= 0, `expected ${n}`);
  return i;
};
const inOrder = (s: string, needles: string[]): void => {
  const idx = needles.map((n) => at(s, n));
  assert.deepEqual(
    [...idx].sort((a, b) => a - b),
    idx,
    needles.join(" > "),
  );
};
const thread = (s: Sample): Thread =>
  (
    s.data.screens.query("chats.conversation", "thread", { threadId: s.data.threadId }).getSnapshot() as {
      data: { thread: Thread };
    }
  ).data.thread;
const msgs = (s: Sample): Message[] =>
  (
    s.data.screens.query("chats.conversation", "messages", { threadId: s.data.threadId }).getSnapshot() as {
      data: { messages: Message[] };
    }
  ).data.messages;
const ctx = (s: Sample) => ({ meId: "usr_ilian", nameOf: s.data.nameOf, kindOf: s.data.kindOf, clock: s.data.clock() });

test("the page reads: header with title and faces, your bubbles, Intake's folded work, cards, the composer line", () => {
  const out = html(createSample("idle"));
  inOrder(out, [
    'data-testid="conversation-head"',
    'data-testid="conversation-title"',
    'data-testid="participants-button"',
    "New customer: Elena Park",
    "Intake is on it",
    "Worked 14s · 3 steps",
    "Tuesday has two openings",
    "Book 2pm.",
    "Worked 6s · 2 steps",
    'data-testid="composer"',
  ]);
  assert.ok(has(out, "customer-signup.pdf") && has(out, 'data-testid="proposal-b2"'));
  assert.ok(has(out, "Intake will reply") && has(out, "Message Intake…"));
});

test("the model still says Intake leads and Docs listens; the header has no face stack", () => {
  const s = createSample("idle");
  const out = html(s);
  assert.ok(
    !has(out, 'data-testid="face-agt_intake"') && !has(out, 'data-testid="conversation-faces"'),
    "the faces live in the people popover now, not the header",
  );
  assert.deepEqual(
    faces(thread(s), s.data.nameOf, []).map((f) => [f.name, f.mode]),
    [
      ["Intake", "lead"],
      ["Docs", "listen"],
    ],
  );
  assert.equal(swapNeeded(thread(s), "agt_docs")?.agentId, "agt_intake");
  assert.equal(swapNeeded(thread(s), "agt_intake"), null);
});

test("who will reply comes from the engine's route(): the lead, a mention, a person, or nobody", () => {
  const s = createSample("idle");
  const t = thread(s);
  assert.equal(whoLine(t, s.data.nameOf), "Intake will reply");
  assert.deepEqual(respondersFor(t, [], "usr_ilian"), ["agt_intake"]);
  assert.deepEqual(respondersFor(t, mentionsIn("@Docs check this", DIRECTORY), "usr_ilian"), ["agt_docs"]);
  assert.deepEqual(respondersFor(t, mentionsIn("@Maya can you look", DIRECTORY), "usr_ilian"), []);
  const none = createSample("nolead");
  assert.equal(whoLine(thread(none), none.data.nameOf), "No agent will reply. @mention one");
  assert.equal(leadOf(thread(none)), undefined);
  assert.ok(has(html(none), "No agent will reply"));
});

test("the last 50 messages are on the page; older ones are one request away and merge without repeats", () => {
  const s = createSample("long");
  const live = msgs(s);
  assert.equal(live.length, WINDOW);
  const out = html(s);
  assert.ok(has(out, 'data-testid="earlier-button"') && has(out, "Show earlier messages"));
  assert.ok(!has(out, "Question 1:"), "the oldest message is not drawn");
  const page = s.data.screens
    .query("chats.conversation", "messages", { threadId: "c1", before: beforeCursor(live)! })
    .getSnapshot() as unknown as { data: { messages: Message[]; hasMore: boolean } };
  assert.equal(page.data.messages.length, 50);
  const all = mergePages(live, page.data.messages);
  assert.equal(all.length, 100);
  assert.equal(mergePages(all, page.data.messages).length, 100, "no repeats");
  assert.equal(lastMessages(all, 50).hiddenLocal, 50);
  assert.deepEqual(
    byOrder(all).map((m) => m.threadSeq),
    [...all].map((m) => m.threadSeq).sort((a, b) => a - b),
  );
});

test("while an agent works a plain send queues; Interrupt sends it now with the new message's id", async () => {
  const s = createSample("streaming");
  assert.deepEqual(workingAgents(msgs(s), new Set(["m7"])), ["agt_intake"]);
  assert.equal(sendKind("interrupt", false), "queue");
  assert.equal(sendKind("interrupt", true), "interrupt");
  await act.sendMessage(s.data, {
    text: "Use Thursday instead",
    mentions: [],
    key: "k1",
    kind: "queue",
    working: true,
  });
  assert.deepEqual(
    s.calls.map((c) => c.cap),
    ["chat.post"],
  );
  await act.sendMessage(s.data, {
    text: "Stop, use Thursday",
    mentions: [],
    key: "k2",
    kind: "interrupt",
    working: true,
  });
  assert.deepEqual(
    s.calls.map((c) => c.cap),
    ["chat.post", "chat.post", "engine.interrupt"],
  );
  const sentId = msgs(s).find((m) => m.body === "Stop, use Thursday")!.messageId;
  assert.deepEqual(s.calls[2]!.input, { threadId: "c1", messageId: sentId });
  assert.equal(queuedCount(msgs(s), "usr_ilian", true), 2);
  assert.equal(queueNote(2, "Intake"), "2 messages queued for Intake's next step");
  assert.equal(queueNote(2, "Intake", true), "At the next step", "an engine that steers takes it at its next step");
  assert.equal(
    queueNote(1, "Intake", false, false),
    "After this: it goes in when this turn ends",
    "someone else's turn is not steered",
  );
});

test("one chat.post gives one message and one bubble on the page, never two", async () => {
  const s = createSample("streaming");
  const body = "Draft the welcome email for the new clients";
  await act.sendMessage(s.data, { text: body, mentions: [], key: "once-1", kind: "queue", working: false });
  assert.deepEqual(
    s.calls.map((c) => c.cap),
    ["chat.post"],
    "one send is one call",
  );
  assert.equal(msgs(s).filter((m) => m.body === body).length, 1, "one message in the thread");
  assert.equal(html(s).split(body).length - 1, 1, "one bubble on the page");
});

test("stop and stop all: the head stays quiet while agents work (the stop is the composer's), and each stop calls its capability; the steps are kept", async () => {
  const s = createSample("busy");
  const out = html(s);
  assert.ok(
    !has(out, 'data-testid="stop-button"') && !has(out, 'data-testid="conversation-live"'),
    "no stop and no marker in the head (G3)",
  );
  assert.ok(has(out, "Working") && has(out, 'data-testid="helpers-button"') && has(out, "2 helpers running"));
  const working = workingAgents(msgs(s));
  assert.deepEqual(working.sort(), ["agt_docs", "agt_intake"]);
  assert.equal(stopLabel(working, s.data.nameOf), "Stop all");
  assert.equal(stopLabel(["agt_docs"], s.data.nameOf), "Stop Docs");
  await act.stopAgent(s.data, "agt_docs");
  assert.deepEqual(s.calls[0], { cap: "engine.stop", input: { threadId: "c1", agentId: "agt_docs" } });
  assert.deepEqual(workingAgents(msgs(s)), ["agt_intake"]);
  await act.stopAll(s.data);
  assert.equal(s.calls[1]!.cap, "engine.stop_all");
  assert.deepEqual(workingAgents(msgs(s)), []);
  assert.ok(
    msgs(s).every((m) => m.blocks.length === 0 || m.blocks.every((b) => b.state !== "live")) &&
      msgs(s).some((m) => m.blocks.length > 0),
    "steps stay",
  );
});

test("mode: making Docs lead turns Intake into a listener; one lead per thread", async () => {
  const s = createSample("idle");
  await s.data.call("threads.agent_settings.set", { threadId: "c1", agentId: "agt_docs", mode: "lead" });
  assert.deepEqual(
    thread(s).agents.map((a) => [a.agentId, a.mode]),
    [
      ["agt_intake", "listen"],
      ["agt_docs", "lead"],
    ],
  );
  assert.ok(has(html(s), "Docs will reply"));
  await s.data.call("threads.add_agent", { threadId: "c1", agentId: "agt_research", mode: "listen" });
  await act.removeAgent(s.data, "agt_docs");
  assert.deepEqual(
    thread(s).agents.map((a) => a.agentId),
    ["agt_intake", "agt_research"],
  );
});

test("streaming: text is on the page up to the last delta, with the work folded and Working in the header", () => {
  const s = createSample("streaming");
  const out = html(s);
  assert.ok(has(out, 'data-testid="body-m7"') && has(out, "setup fee") && has(out, "deposit is"));
  assert.ok(
    has(out, "Worked 8s · 2 steps") &&
      !has(out, 'data-testid="conversation-live"') &&
      !has(out, 'data-testid="stop-button"'),
  );
  s.push(" Shall I send it to Maya?");
  assert.ok(has(html(s), "Shall I send it to Maya?"));
});

test("streamed deltas append once per frame", () => {
  let frame: (() => void) | null = null;
  const store = createStreamStore({
    request: (cb) => {
      frame = () => cb(0);
      return 1;
    },
    cancel: () => {
      frame = null;
    },
  });
  for (let i = 0; i < 100; i++) store.push("word ");
  assert.equal(store.stats().appends, 0, "nothing is appended before the frame");
  (frame as (() => void) | null)?.();
  assert.equal(store.stats().deltas, 100);
  assert.equal(store.stats().appends, 1, "one append for 100 deltas");
});

test("an error is one inline row: what, why, next, Details, Copy id; Retry carries the turn", async () => {
  const s = createSample("errors");
  const out = html(s);
  assert.ok(
    has(out, "Docs did not read price-list.csv") && has(out, "Restricted data only goes to a model on your computer."),
  );
  // the status card pattern: one primary fix in view; the other next steps, Retry, Details, Copy id and Report sit under its "..." menu
  for (const t of ["Switch to Llama 3.3 on this computer"]) assert.ok(has(out, t), t);
  assert.ok(has(out, 'data-testid="err-more"'), "the More menu is on the card");
  assert.ok(
    has(out, "Changed 1 file in Harbor project") && has(out, "Review changes") && has(out, "Harbor order form"),
  );
  await act.retryTurn(s.data, "turn_9").catch(() => undefined);
  assert.equal(s.calls[0]!.cap, "engine.turn.retry");
});

test("the buttons on a failed reply: Install runs the reply again so the turn sets the engine up, in one press; Unlock asks for the password and then sends the stopped reply again, once", async () => {
  const s = createSample("errors");
  const said: string[] = [];
  const copiedBefore = s.copied.length;
  await act.errorAction(s.data, "install:codex", "turn_9", (t) => said.push(t));
  const installs = s.calls.filter((c) => c.cap === "engine.turn.retry");
  assert.equal(installs.length, 1, "one press, one retry of that turn: the new turn waits while Vyre sets Codex up");
  assert.deepEqual(installs[0]?.input, { turnId: "turn_9" });
  assert.equal(s.copied.length, copiedBefore, "no command is copied");
  assert.deepEqual(said, [], "nothing to read: the turn's own live line says Setting up Codex");
  s.calls.splice(0, s.calls.length);

  // no way to open the key here: a sentence, and nothing is retried
  await act.errorAction(s.data, "unlock_vault", "turn_9", (t) => said.push(t));
  assert.equal(s.calls.filter((c) => c.cap === "engine.turn.retry").length, 0);

  let asked = 0,
    open = false;
  const withKey = {
    ...s.data,
    nav: {
      ...s.data.nav,
      unlockVault: async () => {
        asked++;
        return open;
      },
    },
  };
  await act.errorAction(withKey, "unlock_vault", "turn_9", (t) => said.push(t));
  assert.equal(asked, 1);
  assert.equal(s.calls.filter((c) => c.cap === "engine.turn.retry").length, 0, "Cancel leaves the reply as it was");
  open = true;
  await act.errorAction(withKey, "unlock_vault", "turn_9", (t) => said.push(t));
  const retries = s.calls.filter((c) => c.cap === "engine.turn.retry");
  assert.equal(retries.length, 1, "the key opened, so the turn that stopped runs again");
  assert.deepEqual(retries[0]?.input, { turnId: "turn_9" });
});

test("cards: a plan waits for approval and a question waits for an answer; both write", async () => {
  const s = createSample("plan");
  const out = html(s);
  assert.ok(
    has(out, "Harbor onboarding plan") &&
      has(out, 'data-testid="blk-plan-p1-approve"') &&
      has(out, "Send the order form"),
  );
  assert.ok(has(out, "Who signs the order form?") && has(out, "Maya Chen") && has(out, "Omar Haddad"));
  await act.answerBlock(s.data, "q1", "maya");
  await act.approvePlan(s.data, "plan_1");
  await act.setPlanMode(s.data, false);
  assert.deepEqual(
    s.calls.map((c) => c.cap),
    ["chat.answer_block", "chat.approve_plan", "threads.set_plan_mode"],
  );
  assert.ok(has(html(s), "You answered: Maya Chen"), "the shared question card shows the answer that was written");
});

test("message writes: edit, pin, react, thread and delete go through their capabilities and change the page", async () => {
  const s = createSample("idle");
  await act.editMessage(s.data, "m3", "Book 4pm.");
  await act.setPinned(s.data, "m3", true);
  await act.react(s.data, "m4", "👍", false);
  const tid = await act.openMessageThread(s.data, "m4");
  const out = html(s);
  assert.ok(has(out, "Book 4pm.") && has(out, "edited") && has(out, 'data-testid="pinned-m3"') && has(out, "👍 1"));
  assert.equal(tid, "t_m4");
  await act.deleteMessage(s.data, "m3");
  assert.ok(!has(html(s), "Book 4pm."));
  assert.ok(has(html(createSample("idle")), 'data-testid="hover-m3"'), "every row has its toolbar");
});

test("states: offline, closed, empty frame before data, and no em dash", () => {
  assert.ok(
    !has(html(createSample("idle", { online: false })), 'data-testid="conversation-offline"') &&
      has(html(createSample("idle", { online: false })), "Tuesday has two openings"),
    "offline is the shell's pill, said once: the chat header does not repeat it",
  );
  assert.ok(
    has(html(createSample("closed")), 'data-testid="conversation-closed"') &&
      !has(html(createSample("closed")), 'data-testid="composer-field"'),
  );
  assert.ok(
    has(clean(renderToStaticMarkup(<ConversationLoading />)), 'data-testid="conversation-loading"') &&
      has(clean(renderToStaticMarkup(<Conversation />)), 'data-testid="conversation-loading"'),
  );
  const variants: Variant[] = ["idle", "streaming", "busy", "errors", "plan", "long", "nolead", "closed"];
  for (const v of variants) assert.ok(!html(createSample(v)).includes(String.fromCharCode(0x2014)), v);
});

test("work folds, day labels and timeline grouping", () => {
  const s = createSample("idle");
  const m2 = msgs(s).find((m) => m.messageId === "m2")!;
  assert.equal(workOf(m2)?.summary, "Worked 14s · 3 steps");
  assert.equal(dayLabel(SAMPLE_NOW, s.data.clock()), "Today");
  assert.equal(dayLabel(SAMPLE_NOW - 86_400_000, s.data.clock()), "Yesterday");
  const kinds = timeline(msgs(s), ctx(s)).map((i) => i.kind);
  assert.deepEqual(kinds.slice(0, 4), ["day", "me", "event", "other"]);
});

const noActions = {
  copy: () => undefined,
  edit: () => undefined,
  setPinned: () => undefined,
  react: () => undefined,
  openThread: () => undefined,
  remove: () => undefined,
  openAgent: () => undefined,
  openBeside: () => undefined,
  answer: async () => true,
  approvePlan: () => undefined,
  retryTurn: () => undefined,
  errorNext: () => undefined,
  retrySend: () => undefined,
  discardSend: () => undefined,
  showMenu: () => undefined,
  host: { invoke: () => undefined, open: () => undefined },
};

/* ---------- the lead's review (changes requested): the proposal inline, the plan card, the header, the composer ---------- */

test("the AGENT.md proposal is inline: the diff with Allow, Edit and Deny, not a collapsed card", () => {
  const s = createSample("idle");
  const out = html(s);
  const block = msgs(s).find((m) => m.messageId === "m5")!.blocks[0]!;
  assert.ok(isProposal(block));
  assert.ok(has(out, " · proposed by Intake"));
  inOrder(out, [
    'data-testid="proposal-b2"',
    "2 changes",
    'data-testid="proposal-b2-why"',
    "## How you work",
    "4. Offer three demo times using the booking tool.",
    "Skip Thursday mornings.",
    "## You do not",
    "Offer Thursday morning times",
    'data-testid="proposal-b2-accept"',
    'data-testid="proposal-b2-edit-open"',
    'data-testid="proposal-b2-reject"',
  ]);
  assert.ok(has(out, "Allow") && has(out, "Edit") && has(out, "Deny"));
  assert.ok(!has(out, "Intake wants to change its instructions"), "no collapsed card");
  assert.equal(changeCount(1), "1 change");
});

test("Accept and Reject are the changeset capabilities; an edit goes back as a request with the lines; a person who may not accept suggests", async () => {
  const s = createSample("idle");
  const d = proposalData(msgs(s).find((m) => m.messageId === "m5")!.blocks[0]!.data);
  const host = {
    invoke: (cap: string, input: Record<string, unknown>) => s.data.call(cap, input),
    open: () => undefined,
  };
  const acts = proposalActs(host, d, "b2");
  await acts.accept();
  await acts.reject();
  await acts.sendEdited(["4. Offer three times. Never Thursday mornings.", "  "]);
  await acts.suggest();
  assert.deepEqual(
    s.calls.map((c) => c.cap),
    ["changesets.approve", "changesets.discard", "changesets.request_changes", "changesets.request_changes"],
  );
  const approve = s.calls[0]!.input as { changesetId: string; idempotencyKey: string };
  assert.equal(approve.changesetId, "chg_cs1");
  assert.ok(approve.idempotencyKey.startsWith("idem_b2_approve_"));
  assert.equal(
    (s.calls[2]!.input as { note: string }).note,
    editedNote("AGENT.md", ["4. Offer three times. Never Thursday mornings."]),
  );
  assert.ok((s.calls[3]!.input as { note: string }).note.startsWith("Suggested to Maya Chen: "));
});

test("the plan card is on the page: name, open comments", () => {
  const s = createSample("idle");
  const out = html(s);
  const block = msgs(s)
    .find((m) => m.messageId === "m4")!
    .blocks.find((b) => b.id === "pl1")!;
  assert.ok(isPlanFile(block));
  inOrder(out, ['data-testid="plancard-pl1"', "Plan · 1 open comment", "customer-signup.pdf"]);
  assert.equal(planFileLine(2), "Plan · 2 open comments");
});

test("the calm header: title, a quiet people count, the pane and More", () => {
  const s = createSample("idle");
  const out = html(s);
  inOrder(out, [
    'data-testid="conversation-title"',
    'data-testid="participants-button"',
    'data-testid="pane-button"',
    'data-testid="more-button"',
  ]);
  assert.ok(
    !has(out, 'data-testid="find-button"') && !has(out, 'data-testid="conversation-people"'),
    "the calm header: a quiet people count and two icons; Find is in the More menu (and on Cmd F)",
  );
  assert.ok(has(out, "3 in this chat"));
  assert.ok(
    !has(out, 'data-testid="add-agent"'),
    "Add people and agents is the footer of the people popover (people-footer)",
  );
});

test("find in chat: matches are ignoring case and accents, counted, and stepped", () => {
  const s = createSample("idle");
  const all = msgs(s);
  assert.deepEqual(findMatches(all, "tuesday"), ["m2", "m4"]);
  assert.deepEqual(findMatches(all, "  "), []);
  assert.deepEqual(findMatches(all, "zzz"), []);
  assert.equal(matchLine(2, 0, "tuesday"), "1 of 2");
  assert.equal(matchLine(0, 0, "zzz"), "No matches");
  assert.equal(matchLine(0, 0, ""), "");
  assert.deepEqual(findMatches([{ ...all[0]!, body: "Café Harbor" }], "cafe"), ["m1"]);
});

test("the composer's pill names who answers and on what model (Opus); the computer lives in the pane; its placeholder names who answers", () => {
  const s = createSample("idle");
  const out = html(s);
  assert.ok(
    has(out, 'data-testid="composer-strip"') &&
      has(out, "Intake will answer on Opus") &&
      !has(out, 'data-testid="computer-button"'),
  );
  assert.ok(has(out, "Message Intake…"));
  assert.equal(modelLabel("opus"), "Opus");
  assert.equal(placeholderFor(thread(s), s.data.nameOf, true), "Queue a message for when Intake finishes…");
  assert.equal(
    placeholderFor(thread(s), s.data.nameOf, true, true),
    "Steer Intake…",
    "a message sent while a steering engine works is steering",
  );
  assert.ok(
    has(html(createSample("nolead")), 'data-testid="composer-strip"'),
    "no lead, nobody @mentioned, but an agent is in the chat: the settings icon is still there",
  );
});

test("switching the model lists the allowed models and sets the lead's model; the header and composer follow", async () => {
  const s = createSample("idle");
  const models = await act.listModels(s.data);
  assert.deepEqual(
    models.map((m) => m.title),
    ["Opus", "Sonnet", "Haiku", "Llama 3.3 on this computer"],
  );
  await act.setModel(s.data, "agt_intake", models[1]!);
  assert.deepEqual(
    s.calls.map((c) => c.cap),
    ["engine.models.list", "engine.set_model"],
  );
  assert.deepEqual(s.calls[1]!.input, {
    threadId: "c1",
    agentId: "agt_intake",
    provider: "anthropic",
    model: "sonnet",
  });
  assert.ok(has(html(s), "Intake will answer on Sonnet"));
});

test("the browser chat-open probe: one warm-up discarded, the median of five against the unchanged 100 ms budget, the worst printed, exactly 50 messages", () => {
  assert.equal(CHAT_OPEN_BUDGET_MS, 100);
  const ok = summarizeOpen([40, 90, 55, 61, 48], 50);
  assert.equal(ok.median, 55);
  assert.equal(ok.worst, 90);
  assert.equal(ok.ok, true, "a worst run over the median does not fail the median");
  assert.equal(summarizeOpen([120, 130, 110, 140, 125], 50).ok, false, "median over the budget fails");
  assert.equal(summarizeOpen([40, 41, 42, 43, 44], 49).ok, false, "not the last 50 messages");
  assert.equal(summarizeOpen([40, 41, 42, 43, 44], 51).ok, false, "not the last 50 messages");
  assert.equal(summarizeOpen([40, 41, 42], 50).ok, false, "fewer than five counted runs");
  assert.equal(summarizeOpen([], 50).ok, false);
});

test("the probe line is never backwards: a fast open with 50 rows is ok, a slow one is over budget, a wrong count says so", () => {
  assert.equal(openVerdict(summarizeOpen([40, 48, 50, 52, 60], 50)), "ok");
  assert.equal(openVerdict(summarizeOpen([110, 120, 130, 140, 150], 50)), "OVER BUDGET");
  assert.equal(openVerdict(summarizeOpen([40, 48, 50, 52, 60], 49)), "WRONG ROW COUNT (49 of 50)");
  assert.equal(openVerdict(summarizeOpen([40, 48], 50)), "TOO FEW RUNS (2 of 5)");
});

test("the long sample's last 50 rows are 50 timeline rows (messages and events), the count the probe checks", () => {
  const s = createSample("long");
  const rows = lastMessages(msgs(s), WINDOW).rows;
  assert.equal(rows.length, 50);
  const out = html(s);
  const n = (out.match(/data-testid="(?:msg|event)-[^"]+"/g) ?? []).length;
  assert.equal(n, 50);
});

test("the diff draws removed lines red and added lines green, and Accept is the dark button with its check while Edit and Reject carry their icons", () => {
  const out = html(createSample("idle"));
  const del = out.slice(
    out.lastIndexOf("<", out.indexOf('data-testid="diff-del"')),
    out.indexOf(">", out.indexOf('data-testid="diff-del"')) + 1,
  );
  const add = out.slice(
    out.lastIndexOf("<", out.indexOf('data-testid="diff-add"')),
    out.indexOf(">", out.indexOf('data-testid="diff-add"')) + 1,
  );
  assert.ok(has(del, "var(--danger)") && has(add, "var(--ok)"));
  assert.equal(out.split('data-testid="diff-del"').length - 1, 1, "one removed line");
  assert.equal(out.split('data-testid="diff-add"').length - 1, 2, "two added lines");
  const accept = out.slice(at(out, 'data-testid="proposal-b2-accept"'), at(out, 'data-testid="proposal-b2-edit-open"'));
  assert.ok(has(accept, "<svg"), "Accept has its check icon");
  const edit = out.slice(at(out, 'data-testid="proposal-b2-edit-open"'), at(out, 'data-testid="proposal-b2-reject"'));
  assert.ok(has(edit, "<svg"), "Edit has its icon");
  const reject = out.slice(
    at(out, 'data-testid="proposal-b2-reject"'),
    at(out, 'data-testid="proposal-b2-reject"') + 900,
  );
  assert.ok(has(reject, "<svg"), "Reject has its icon");
});

test("the error row offers Report a problem, which opens the shared report sheet with the message and the trace id", async () => {
  const { setReportProblemHandler } = await import("../../../../../../ui/src/Menu/index.tsx");
  const seen: { label?: string }[] = [];
  const off = setReportProblemHandler((c) => seen.push(c));
  const { reportProblem } = await import("../../../../../../ui/src/Menu/index.tsx");
  reportProblem({ label: reportLabel("Docs did not read price-list.csv", "tr_5e20b4") });
  off();
  assert.deepEqual(seen, [{ label: "Docs did not read price-list.csv (trace tr_5e20b4)" }]);
  // Report, Details and Copy id sit under the card's "..." menu (the status card pattern: one primary fix, the rest in More)
  assert.ok(has(html(createSample("errors")), 'data-testid="err-more"'));
});

test("the hover bar draws Copy, Edit (yours only) and More while the row is hovered or focused, and none of them before: fifty hidden bars were most of the first frame (G13)", () => {
  const s = createSample("idle");
  const m3 = msgs(s).find((m) => m.messageId === "m3")!;
  const m4 = msgs(s).find((m) => m.messageId === "m4")!;
  const bar = (m: Message, mine: boolean, visible: boolean): string =>
    clean(
      renderToStaticMarkup(
        <HoverBar m={m} mine={mine} byAgent={!mine} a={noActions} onEdit={() => undefined} visible={visible} />,
      ),
    );
  const mine = bar(m3, true, true);
  assert.ok(
    has(mine, 'data-testid="act-copy-m3"') &&
      has(mine, 'data-testid="act-edit-m3"') &&
      has(mine, 'data-testid="act-reply-m3"') &&
      has(mine, 'data-testid="act-more-m3"'),
    "copy, edit, reply, more (React is there where reactions are offered)",
  );
  const theirs = bar(m4, false, true);
  assert.ok(
    has(theirs, 'data-testid="act-copy-m4"') &&
      !has(theirs, 'data-testid="act-edit-m4"') &&
      has(theirs, 'data-testid="act-reply-m4"') &&
      has(theirs, 'data-testid="act-more-m4"'),
    "an agent's message has Reply and More too",
  );
  const idle = bar(m3, true, false);
  assert.ok(has(idle, 'data-testid="hover-m3"') && !has(idle, "act-copy-m3") && !has(idle, "<svg"));
  assert.ok(!has(html(s), 'data-testid="act-copy-m3"'), "a resting page draws no bar buttons");
});

test("a conversation opened with a waiting ask (Ask about this) holds that text in its composer, and takes it once", () => {
  const s = createSample("idle");
  const fill = createComposerFill();
  fill.set("About harbor-order-form.docx: ");
  const out = clean(renderToStaticMarkup(<Conversation data={{ ...s.data, fill }} />));
  assert.ok(out.includes("About harbor-order-form.docx: "), "the text is in the composer");
  assert.equal(fill.take(), undefined, "taken: another conversation does not get it again");
  assert.ok(
    !html(createSample("idle")).includes("About harbor-order-form.docx: "),
    "a conversation with nothing waiting starts empty",
  );
});

test("a link from memory opens the chat at one message: the route carries it, the page marks it, and a message the page does not hold is no mark", async () => {
  const { fromHash, step, START } = await import("../mounts/route.ts");
  assert.deepEqual(fromHash("screen=chats.conversation&threadId=thr_1&m=msg_9").route, {
    view: "chat",
    threadId: "thr_1",
    focus: "msg_9",
  });
  assert.deepEqual(fromHash("screen=chats.conversation&threadId=thr_1").route, { view: "chat", threadId: "thr_1" });
  assert.deepEqual(step(START, { t: "chat", threadId: "thr_2", focus: "msg_3" }).route, {
    view: "chat",
    threadId: "thr_2",
    focus: "msg_3",
  });
  assert.deepEqual(
    step(START, { t: "chat", threadId: "thr_2" }).route,
    { view: "chat", threadId: "thr_2" },
    "a click on a chat carries no focus",
  );
  const s = createSample("idle");
  const plain = html(s);
  const marked = clean(renderToStaticMarkup(<Conversation data={{ ...s.data, focus: "m2" }} />));
  assert.ok(has(marked, 'data-testid="msg-m2"'));
  assert.notEqual(marked, plain, "the focused message is drawn marked");
  const missing = clean(renderToStaticMarkup(<Conversation data={{ ...s.data, focus: "msg_nowhere" }} />));
  assert.equal(missing, plain, "a message that is not in the chat marks nothing");
});

test("a message the engine has handed to the agent is no longer shown as waiting; one it still holds is", async () => {
  const { stillWaiting } = await import("./QueueWaiting.tsx");
  const items = [{ messageId: "m1", state: "consumed" }, { messageId: "m2", state: "queued" }, { state: "queued" }];
  assert.deepEqual(stillWaiting(["m1", "m2", "m3"], items), ["m2"]);
  assert.deepEqual(stillWaiting(["m1"], []), [], "the engine holds nothing: nothing is waiting");
});

test("in a chat with more than one person each reply says whose account it ran on; alone it says nothing", () => {
  const s = createSample("idle");
  const reply = { ...msgs(s).find((m) => m.author.kind === "agent")!, kind: "agent" as const, body: "Done." };
  const line = (shared: boolean, paidBy = "usr_sara"): string | undefined => {
    const items = timeline([{ ...reply, paidBy }], {
      meId: "usr_ilian",
      nameOf: () => "Sara Khan",
      kindOf: () => "agent",
      clock: s.data.clock(),
      shared,
    });
    const other = items.find((i) => i.kind === "other");
    return other?.kind === "other" ? other.paidLine : undefined;
  };
  assert.equal(line(true), "On Sara’s account");
  assert.equal(line(true, "usr_ilian"), "On your account");
  assert.equal(line(false), undefined);
});

test("the header's faces: the other people of a chat, never the viewer, listed once", () => {
  const members = [
    { kind: "person", id: "usr_me" },
    { kind: "person", id: "usr_maya" },
    { kind: "person", id: "usr_maya" },
    { kind: "agent", id: "agt_a" },
    { kind: "person", id: "usr_omar" },
  ] as never;
  assert.deepEqual(otherPeople({ members }, "usr_me"), ["usr_maya", "usr_omar"]);
  assert.deepEqual(otherPeople({ members: [{ kind: "person", id: "usr_me" }] as never }, "usr_me"), []);
});

test("Continue on a reply stopped for an update runs that turn again, once, with nothing posted", async () => {
  const s = createSample("errors");
  const said: string[] = [];
  await act.errorAction(s.data, "continue_turn:trn_stopped", undefined, (t) => said.push(t));
  const retries = s.calls.filter((c) => c.cap === "engine.turn.retry");
  assert.deepEqual(
    retries.map((c) => c.input),
    [{ turnId: "trn_stopped" }],
    "one press, one retry of that very turn",
  );
  assert.equal(
    s.calls.some((c) => c.cap === "chat.post"),
    false,
    "the message is not posted again",
  );
  assert.deepEqual(said, []);
});

test("the header keeps its name: faces go before it is cut, the lead agent's face last", async () => {
  const { headerTier } = await import("./Conversation.tsx");
  assert.equal(headerTier(0), "full", "unmeasured");
  assert.equal(headerTier(900), "full");
  assert.equal(headerTier(720), "full");
  assert.equal(headerTier(719), "lead");
  assert.equal(headerTier(420), "lead");
  assert.equal(headerTier(419), "bare");
});
