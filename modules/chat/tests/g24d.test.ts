// Group d of the chat handlers (P-L2_24d): transcript, plan and question blocks, helpers, handoff. Every capability has a success case checked against its frozen input and output schema and its
// declared events, and a refusal case checked by error code.
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import {
  DRAFTER,
  INTAKE,
  MAYA,
  REVIEWER,
  assertEventsConform,
  contractErrors,
  failure,
  harness,
} from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { g24dHandlers as g } from "../handlers/g24d.ts";
import { answerBlock, approvePlan, start } from "../handlers/thread.ts";
import { insertMessage } from "../projections.ts";

const NAMES = Object.keys(g);
const cap = (name: string) => registry.capabilities.filter((c) => c.name === name).sort((a, b) => b.v - a.v)[0]!;
const chatOf = async (hn: Harness): Promise<string> =>
  (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
const turn = (n: number) => `trn_t${n}`;
const rows = (text: string) => [
  { role: "user", kind: "text", content: text },
  { role: "assistant", kind: "text", content: { text: `answer to ${text}` } },
];

/** Run, then check the answer against the output schema, the events against the capability's list and their payloads against the event schemas. */
async function ok<T>(hn: Harness, name: string, input: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
  assert.deepEqual(contractErrors(name, "in", input), [], `${name}: input`);
  hn.clear();
  const out = await run();
  assert.deepEqual(contractErrors(name, "out", out), [], `${name}: output`);
  for (const e of hn.emitted)
    assert.ok((cap(name).emits as readonly string[]).includes(e.name), `${name} emitted undeclared ${e.name}`);
  assert.deepEqual(assertEventsConform(hn), [], name);
  return out;
}
async function refuses(hn: Harness, name: string, code: string, run: () => Promise<unknown>): Promise<void> {
  assert.equal(await failure(run), code, name);
  assert.ok((cap(name).errors as readonly string[]).includes(code), `${name} does not declare ${code}`);
}

test("the table holds the twenty-one capabilities of this group, all frozen chat capabilities, each example input valid", () => {
  assert.equal(NAMES.length, 21); // chat.transcript.brief (the one page of a chat), and the 13, plus chat.question.withdraw (l-learn2), chat.helper.steer (l-crews: ask a running helper) and the three helper notes (chat.helper.note, chat.helper.note_seen, chat.helper.notes), plus chat.helper.restart (Change model), plus chat.reviewer.check
  for (const name of NAMES) {
    const c = cap(name);
    assert.equal(c.module, "chat", name);
    assert.ok(c.examples.length > 0, `${name} has an example`);
    for (const ex of c.examples)
      assert.deepEqual(contractErrors(name, "in", ex.input), [], `${name}: example ${ex.name}`);
  }
});

test("transcript: append, get, read, summary", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const input = {
    threadId,
    turnId: turn(1),
    rows: [
      ...rows("fix the login page"),
      { role: "tool", kind: "tool_call", content: { cmd: "ls" }, toolName: "Bash", toolCallId: "tc1" },
    ],
  };
  const out = await ok(hn, "chat.transcript.append", input, () => g["chat.transcript.append"](hn.ctx, input));
  assert.equal(out.appended, 3);
  // the same turn again is the same turn
  assert.equal((await g["chat.transcript.append"](hn.ctx, input)).appended, 3);
  assert.equal(hn.rows("SELECT idx FROM chat_transcript_row WHERE thread = ?", threadId).length, 3);
  await g["chat.transcript.append"](hn.ctx, { threadId, turnId: turn(2), rows: rows("second") });
  assert.deepEqual(
    hn.rows("SELECT idx FROM chat_transcript_row WHERE thread = ? ORDER BY idx", threadId).map((r) => r["idx"]),
    [1, 2, 3, 4, 5],
  );

  const got = await ok(hn, "chat.transcript.get", { threadId, turnId: turn(1) }, () =>
    g["chat.transcript.get"](hn.ctx, { threadId, turnId: turn(1) }),
  );
  assert.deepEqual(
    got.rows.map((r) => r.idx),
    [1, 2, 3],
  );
  assert.equal(got.rows[2]!.toolName, "Bash");

  const rd = { threadId, fromIdx: 1, limit: 2 };
  const first = await ok(hn, "chat.transcript.read", rd, () => g["chat.transcript.read"](hn.ctx, rd));
  assert.match(first.markdown, /fix the login page/);
  assert.equal(first.next, 3);
  const rest = await g["chat.transcript.read"](hn.ctx, { threadId, fromIdx: first.next!, limit: 10 });
  assert.equal(rest.next, undefined);
  assert.match(rest.markdown, /second/);

  const empty = await ok(hn, "chat.transcript.summary", { threadId }, () =>
    g["chat.transcript.summary"](hn.ctx, { threadId }),
  );
  assert.equal(empty.upToIdx, 0);
  assert.equal(empty.transcriptPath, `chats/${threadId}/transcript.md`);
});

test("transcript: a credential never reaches the stored rows", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const key = ["sk", "ant", "a".repeat(30)].join("-");
  await g["chat.transcript.append"](hn.ctx, {
    threadId,
    turnId: turn(1),
    rows: [{ role: "user", kind: "text", content: `use ${key} please` }],
  });
  const stored = String(hn.rows("SELECT content FROM chat_transcript_row WHERE thread = ?", threadId)[0]!["content"]);
  assert.ok(!stored.includes(key));
  assert.match(stored, /redacted/);
});

test("transcript refusals: missing thread, empty turn, another chat's turn, a stranger", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const other = await chatOf(hn);
  await g["chat.transcript.append"](hn.ctx, { threadId, turnId: turn(1), rows: rows("one") });
  await refuses(hn, "chat.transcript.append", "validation.not_found", () =>
    g["chat.transcript.append"](hn.ctx, { threadId: "thr_none", turnId: turn(9), rows: rows("x") }),
  );
  await refuses(hn, "chat.transcript.append", "validation.bad_input", () =>
    g["chat.transcript.append"](hn.ctx, { threadId, turnId: turn(9), rows: [] }),
  );
  await refuses(hn, "chat.transcript.append", "validation.bad_input", () =>
    g["chat.transcript.append"](hn.ctx, { threadId: other, turnId: turn(1), rows: rows("x") }),
  );
  await refuses(hn, "chat.transcript.get", "validation.not_found", () =>
    g["chat.transcript.get"](hn.ctx, { threadId, turnId: "trn_none" }),
  );
  await refuses(hn, "chat.transcript.read", "validation.not_found", () =>
    g["chat.transcript.read"](hn.person(MAYA), { threadId }),
  );
  await refuses(hn, "chat.transcript.summary", "validation.not_found", () =>
    g["chat.transcript.summary"](hn.person(MAYA), { threadId }),
  );
  await refuses(hn, "chat.transcript.summarize", "validation.not_found", () =>
    g["chat.transcript.summarize"](hn.ctx, { threadId: "thr_none" }),
  );
});

test("transcript search finds words in the asker's own chats only", async () => {
  const hn = harness();
  const mine = await chatOf(hn);
  const maya = (await start(hn.person(MAYA), { kind: "chat", agentIds: [DRAFTER] })).thread["threadId"] as string;
  await g["chat.transcript.append"](hn.ctx, {
    threadId: mine,
    turnId: turn(1),
    rows: rows("the retainer agreement for Northwind"),
  });
  await g["chat.transcript.append"](hn.person(MAYA), {
    threadId: maya,
    turnId: turn(2),
    rows: rows("retainer secrets"),
  });
  const input = { q: "retainer northwind", limit: 5 };
  const out = await ok(hn, "chat.transcript.search", input, () => g["chat.transcript.search"](hn.ctx, input));
  assert.deepEqual(new Set(out.hits.map((h) => h.threadId)), new Set([mine]));
  const user = out.hits.find((h) => h.idx === 1)!;
  assert.equal(user.role, "user");
  assert.match(user.link, /transcript\.md#1$/);
  assert.equal((await g["chat.transcript.search"](hn.ctx, { q: "retainer", agentId: DRAFTER })).hits.length, 0);
  assert.equal(
    (await g["chat.transcript.search"](hn.ctx, { q: "retainer", mode: "semantic", threadId: mine })).hits.length,
    2,
  );
  await refuses(hn, "chat.transcript.search", "validation.bad_input", () =>
    g["chat.transcript.search"](hn.ctx, { q: "  " }),
  );
  await refuses(hn, "chat.transcript.search", "validation.bad_input", () =>
    g["chat.transcript.search"](hn.ctx, { q: "retainer", threadId: maya }),
  );
});

test("transcript summarize: no provider call, the extract covers all but the newest twenty turns", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  for (let i = 1; i <= 25; i++)
    await g["chat.transcript.append"](hn.ctx, {
      threadId,
      turnId: turn(i),
      rows: [{ role: "user", kind: "text", content: `question number ${i}` }],
    });
  const out = await ok(hn, "chat.transcript.summarize", { threadId }, () =>
    g["chat.transcript.summarize"](hn.ctx, { threadId }),
  );
  assert.equal(out.upToIdx, 5);
  assert.equal(hn.callLog.length, 0);
  const sum = await g["chat.transcript.summary"](hn.ctx, { threadId });
  assert.equal(sum.upToIdx, 5);
  assert.match(sum.summary, /question number 5/);
  assert.ok(!/question number 6\b/.test(sum.summary));
  assert.equal((await g["chat.transcript.summarize"](hn.ctx, { threadId })).upToIdx, 5);
});

test("chat.question.ask writes the block the answer capability expects", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const input = {
    threadId,
    prompt: "Which court?",
    mode: "single" as const,
    options: [
      { key: "a", label: "Superior" },
      { key: "b", label: "Federal" },
    ],
    allowOther: true,
  };
  const out = await ok(hn, "chat.question.ask", input, () => g["chat.question.ask"](hn.agent(), input));
  assert.deepEqual(hn.names().sort(), ["block.waiting", "message.received"]);
  assert.equal(hn.rows("SELECT state FROM chat_block WHERE id = ?", out.blockId)[0]!["state"], "waiting");
  assert.deepEqual(await answerBlock(hn.ctx, { threadId, blockId: out.blockId!, answer: "b" }), { ok: true });
  const free = await g["chat.question.ask"](hn.agent(), { threadId, prompt: "Is there anything else?", mode: "free" });
  assert.deepEqual(await answerBlock(hn.ctx, { threadId, blockId: free.blockId!, answer: "No" }), { ok: true });
  await refuses(hn, "chat.question.ask", "validation.bad_input", () =>
    g["chat.question.ask"](hn.agent(), { threadId, prompt: "Pick", mode: "single" }),
  );
  await refuses(hn, "chat.question.ask", "validation.bad_input", () =>
    g["chat.question.ask"](hn.agent(), {
      threadId,
      prompt: "Pick",
      mode: "multi",
      options: [
        { key: "a", label: "A" },
        { key: "a", label: "B" },
      ],
    }),
  );
  await refuses(hn, "chat.question.ask", "validation.bad_input", () =>
    g["chat.question.ask"](hn.agent(), { threadId, prompt: " ", mode: "free" }),
  );
  await refuses(hn, "chat.question.ask", "validation.not_found", () =>
    g["chat.question.ask"](hn.person(MAYA), { threadId, prompt: "Hi", mode: "free" }),
  );
});

test("a question can carry a terminal card, and what the person ran comes back as the answer", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const card = {
    kind: "terminal" as const,
    command: "sudo apt install ffmpeg",
    host: "device" as const,
    risk: "danger" as const,
  };
  const q = await g["chat.question.ask"](hn.agent(), {
    threadId,
    prompt: "ffmpeg is needed",
    mode: "single",
    allowOther: true,
    options: [
      { key: "run", label: "Run in my terminal" },
      { key: "copy", label: "Copy" },
      { key: "decline", label: "Decline" },
    ],
    card,
  });
  const stored = JSON.parse(String(hn.rows("SELECT data FROM chat_block WHERE id = ?", q.blockId)[0]!["data"])) as {
    card?: unknown;
  };
  assert.deepEqual(stored.card, card);
  assert.deepEqual(
    await answerBlock(hn.ctx, {
      threadId,
      blockId: q.blockId!,
      answer: { other: "Ran in my terminal (exit 0):\nffmpeg installed" },
    }),
    { ok: true },
  );
  const plain = await g["chat.question.ask"](hn.agent(), { threadId, prompt: "Which one do you want?", mode: "free" });
  assert.equal(
    JSON.parse(String(hn.rows("SELECT data FROM chat_block WHERE id = ?", plain.blockId)[0]!["data"])).card,
    undefined,
  );
});

test("a question made only of mount sources takes the words of what was mounted", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const q = await g["chat.question.ask"](hn.agent(), {
    threadId,
    prompt: "Where is the Q4 deck?",
    mode: "single",
    options: [
      { key: "mount:google_drive", label: "Google Drive" },
      { key: "mount:github", label: "GitHub" },
    ],
  });
  assert.deepEqual(
    await answerBlock(hn.ctx, {
      threadId,
      blockId: q.blockId!,
      answer: 'Mounted "Sales" (folder fld_1). It is shared with you.',
    }),
    { ok: true },
  );
  const plain = await g["chat.question.ask"](hn.agent(), {
    threadId,
    prompt: "Pick",
    mode: "single",
    options: [{ key: "a", label: "A" }],
  });
  await assert.rejects(() => answerBlock(hn.ctx, { threadId, blockId: plain.blockId!, answer: "free words" }));
});

test("plans: propose, approve, tick steps, reject", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const input = {
    threadId,
    title: "Move the file",
    steps: [{ text: "Read it", detail: "all of it" }, { text: "Move it" }],
  };
  const made = await ok(hn, "chat.plan.propose", input, () => g["chat.plan.propose"](hn.agent(), input));
  assert.deepEqual(hn.names().sort(), ["block.waiting", "message.received", "plan.proposed"]);
  const stored = hn.rows("SELECT steps, state FROM chat_plan WHERE id = ?", made.planId)[0]!;
  const steps = JSON.parse(String(stored["steps"])) as Array<{ stepId: string; state: string }>;
  assert.equal(steps.length, 2);
  assert.equal(stored["state"], "proposed");

  // ticking before approval is refused; after approval the steps tick and the plan finishes
  await refuses(hn, "chat.plan.step_done", "validation.bad_input", () =>
    g["chat.plan.step_done"](hn.agent(), { threadId, planId: made.planId!, stepId: steps[0]!.stepId }),
  );
  const approved = await approvePlan(hn.ctx, { threadId, planId: made.planId! });
  assert.equal(approved.plan.state, "approved");
  const tick = { threadId, planId: made.planId!, stepId: steps[0]!.stepId };
  const one = await ok(hn, "chat.plan.step_done", tick, () => g["chat.plan.step_done"](hn.agent(), tick));
  assert.deepEqual(
    one.plan.steps.map((s) => s.state),
    ["done", "todo"],
  );
  assert.deepEqual(hn.names(), ["plan.step_done"]);
  hn.clear();
  assert.deepEqual(
    (await g["chat.plan.step_done"](hn.agent(), tick)).plan.steps.map((s) => s.state),
    ["done", "todo"],
  );
  assert.deepEqual(hn.names(), []);
  await g["chat.plan.step_done"](hn.agent(), { ...tick, stepId: steps[1]!.stepId });
  assert.equal(hn.rows("SELECT state FROM chat_plan WHERE id = ?", made.planId)[0]!["state"], "done");
  await refuses(hn, "chat.plan.step_done", "validation.bad_input", () =>
    g["chat.plan.step_done"](hn.agent(), { ...tick, stepId: "stp_none" }),
  );
  await refuses(hn, "chat.plan.step_done", "validation.not_found", () =>
    g["chat.plan.step_done"](hn.agent(), { ...tick, planId: "pln_none" }),
  );

  // reject: a person sends it back with a note and plan mode stays as it was
  const second = await g["chat.plan.propose"](hn.agent(), { threadId, title: "Again", steps: [{ text: "Try" }] });
  hn.raw.run("UPDATE chat_thread SET modePlan = 1 WHERE id = ?", threadId);
  const rej = { threadId, planId: second.planId!, note: "Too broad" };
  await refuses(hn, "chat.plan.reject", "validation.bad_input", () => g["chat.plan.reject"](hn.agent(), rej));
  assert.deepEqual(await ok(hn, "chat.plan.reject", rej, () => g["chat.plan.reject"](hn.ctx, rej)), { ok: true });
  assert.deepEqual(hn.names().sort(), ["block.answered", "plan.rejected"]);
  assert.equal(hn.rows("SELECT state FROM chat_plan WHERE id = ?", second.planId)[0]!["state"], "rejected");
  assert.equal(hn.rows("SELECT modePlan FROM chat_thread WHERE id = ?", threadId)[0]!["modePlan"], 1);
  assert.match(
    String(hn.rows("SELECT answer FROM chat_block WHERE id = ?", second.blockId)[0]!["answer"]),
    /Too broad/,
  );
  assert.deepEqual(await g["chat.plan.reject"](hn.ctx, rej), { ok: true });
  await refuses(hn, "chat.plan.reject", "validation.bad_input", () =>
    g["chat.plan.reject"](hn.ctx, { threadId, planId: made.planId! }),
  );
  await refuses(hn, "chat.plan.reject", "validation.not_found", () =>
    g["chat.plan.reject"](hn.ctx, { threadId, planId: "pln_none" }),
  );
});

test("plan propose refusals", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  await refuses(hn, "chat.plan.propose", "validation.bad_input", () =>
    g["chat.plan.propose"](hn.agent(), { threadId, title: "Empty", steps: [] }),
  );
  await refuses(hn, "chat.plan.propose", "validation.bad_input", () =>
    g["chat.plan.propose"](hn.agent(), { threadId, title: "Blank", steps: [{ text: " " }] }),
  );
  await refuses(hn, "chat.plan.propose", "validation.not_found", () =>
    g["chat.plan.propose"](hn.agent(), { threadId: "thr_none", title: "x", steps: [{ text: "y" }] }),
  );
  await refuses(hn, "chat.plan.propose", "validation.not_found", () =>
    g["chat.plan.propose"](hn.person(MAYA), { threadId, title: "x", steps: [{ text: "y" }] }),
  );
});

test("a helper told to wait for others of its chat: they are named by title or thread id, the block carries their threads, and an unknown name is refused", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const base = { threadId, agentId: DRAFTER, model: "claude-haiku-4-5", provider: "anthropic", effort: "low" as const };
  const a = await g["chat.helper.start"](hn.agent(), { ...base, title: "Numbers", instruction: "Add the figures." });
  const b = await g["chat.helper.start"](hn.agent(), {
    ...base,
    title: "Docs",
    instruction: "Write it up.",
    dependsOn: ["Numbers", a.helper["threadId"] as string],
  });
  const line = hn.raw.all(
    "SELECT blocks FROM chat_message WHERE thread = ? AND blocks LIKE '%Started a helper: Docs%'",
    threadId,
  ) as Array<{ blocks: string }>;
  const block = (JSON.parse(line[0]!.blocks) as Array<{ type: string; data: { dependsOn?: string[] } }>).find(
    (x) => x.type === "helper",
  );
  assert.deepEqual(block?.data.dependsOn, [a.helper["threadId"]], "both ways of naming it are the one helper, once");
  assert.ok(b.helper["threadId"]);
  await refuses(hn, "chat.helper.start", "validation.bad_input", () =>
    g["chat.helper.start"](hn.agent(), { ...base, title: "Late", instruction: "x", dependsOn: ["Nobody"] }),
  );
});

test("a helper cannot wait for one of earlier work: refused at the start, so the agent that asked knows; one of the same job is accepted", async () => {
  const roots: Record<string, string> = {};
  const nodeOf = (t: string) => `run_${t}`;
  const hn = harness({
    calls: {
      "runs.node.find": (i) => ({
        byThread: Object.fromEntries((i["threadIds"] as string[]).filter((t) => roots[t]).map((t) => [t, nodeOf(t)])),
      }),
      "runs.node.get": (i) => ({ node: { rootRun: roots[String(i["runId"]).slice(4)] } }),
    },
  });
  const threadId = await chatOf(hn);
  const base = { threadId, agentId: DRAFTER, model: "claude-haiku-4-5", provider: "anthropic", effort: "low" as const };
  const a = await g["chat.helper.start"](hn.agent(), { ...base, title: "Numbers", instruction: "Add the figures." });
  const aThread = a.helper["threadId"] as string;
  roots[threadId] = "run_job1";
  roots[aThread] = "run_job1";
  const same = await g["chat.helper.start"](hn.agent(), {
    ...base,
    title: "Docs",
    instruction: "Write.",
    dependsOn: ["Numbers"],
  });
  assert.ok(same.helper["threadId"], "the same job: started");
  roots[aThread] = "run_job0";
  await refuses(hn, "chat.helper.start", "validation.bad_input", () =>
    g["chat.helper.start"](hn.agent(), { ...base, title: "Late", instruction: "x", dependsOn: ["Numbers"] }),
  );
});

test("a retry names the helper of this chat it starts again; another thread is refused; the block carries it", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const base = { threadId, agentId: DRAFTER, model: "claude-haiku-4-5", provider: "anthropic", effort: "low" as const };
  const a = await g["chat.helper.start"](hn.agent(), { ...base, title: "Numbers", instruction: "Add the figures." });
  const retry = await g["chat.helper.start"](hn.agent(), {
    ...base,
    title: "Numbers",
    instruction: "Add the figures.",
    retryOf: a.helper["threadId"] as string,
  });
  const line = hn.raw.all(
    "SELECT blocks FROM chat_message WHERE thread = ? AND blocks LIKE '%Started a helper: Numbers%' ORDER BY rowid DESC",
    threadId,
  ) as Array<{ blocks: string }>;
  const block = (JSON.parse(line[0]!.blocks) as Array<{ type: string; data: { retryOf?: string } }>).find(
    (x) => x.type === "helper",
  );
  assert.equal(block?.data.retryOf, a.helper["threadId"]);
  assert.ok(retry.helper["threadId"]);
  await refuses(hn, "chat.helper.start", "validation.bad_input", () =>
    g["chat.helper.start"](hn.agent(), { ...base, title: "x", instruction: "y", retryOf: threadId }),
  );
});

test("helpers: start, list, refusals", async () => {
  const hn = harness();
  const threadId = await chatOf(hn);
  const input = {
    threadId,
    title: "Check the dates",
    instruction: "List every date in the deed.",
    agentId: DRAFTER,
    model: "claude-haiku-4-5",
    provider: "anthropic",
    effort: "low" as const,
  };
  const out = await ok(hn, "chat.helper.start", input, () => g["chat.helper.start"](hn.agent(), input));
  assert.deepEqual(hn.names().sort(), ["helper.started", "message.received", "message.received", "thread.started"]);
  assert.equal(out.helper["kind"], "helper");
  assert.equal(out.helper["parentThreadId"], threadId);
  assert.equal((out.helper["path"] as unknown[]).length, 2);
  const agents = out.helper["agents"] as Array<Record<string, unknown>>;
  assert.equal(agents[0]!["agentId"], DRAFTER);
  assert.equal(agents[0]!["model"], "claude-haiku-4-5");

  const list = await ok(hn, "chat.helpers.list", { threadId }, () => g["chat.helpers.list"](hn.ctx, { threadId }));
  assert.equal(list.helpers.length, 1);
  assert.equal(list.helpers[0]!.status, "running");
  assert.equal(list.helpers[0]!.agentId, DRAFTER);
  // a helper starts helpers of its own, one level: the second level starts no further
  const nested = await g["chat.helper.start"](hn.agent(), { threadId: out.helper["threadId"] as string, title: "Nested", instruction: "x" });
  await refuses(hn, "chat.helper.start", "validation.bad_input", () =>
    g["chat.helper.start"](hn.agent(), { threadId: nested.helper["threadId"] as string, title: "Too deep", instruction: "x" }),
  );
  hn.raw.run("UPDATE chat_thread SET closedAt = ? WHERE id = ?", hn.clock.t, out.helper["threadId"]);
  assert.equal((await g["chat.helpers.list"](hn.ctx, { threadId })).helpers[0]!.status, "done");
  await refuses(hn, "chat.helper.start", "validation.bad_input", () =>
    g["chat.helper.start"](hn.agent(), { threadId, title: "", instruction: "x" }),
  );
  await refuses(hn, "chat.helper.start", "validation.not_found", () =>
    g["chat.helper.start"](hn.person(MAYA), { threadId, title: "t", instruction: "x" }),
  );
  await refuses(hn, "chat.helpers.list", "validation.not_found", () =>
    g["chat.helpers.list"](hn.person(MAYA), { threadId }),
  );
});

test("helpers count against the chat's one budget of agent turns (owner ruling, 3 Nov): each brief and each result is a turn, and at the limit no helper starts", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: 4 } }) } });
  const threadId = await chatOf(hn);
  const input = { threadId, title: "Check the dates", instruction: "List every date.", agentId: DRAFTER };
  const one = await g["chat.helper.start"](hn.agent(INTAKE), input);
  const line = (
    hn.raw.all("SELECT depth FROM chat_message WHERE thread = ? ORDER BY threadSeq DESC LIMIT 1", threadId) as Array<{
      depth: number;
    }>
  )[0]!;
  assert.equal(line.depth, 1, "the brief is one agent turn");
  const brief = (
    hn.raw.all("SELECT depth FROM chat_message WHERE thread = ?", one.helper["threadId"]) as Array<{ depth: number }>
  )[0]!;
  assert.equal(brief.depth, 1, "the helper's own chat starts from the same count");
  await g["chat.helper.start"](hn.agent(INTAKE), { ...input, title: "Second" });
  await g["chat.helper.start"](hn.agent(INTAKE), { ...input, title: "Third" });
  await refuses(hn, "chat.helper.start", "validation.bad_input", () =>
    g["chat.helper.start"](hn.agent(INTAKE), { ...input, title: "Fourth" }),
  );
  // a line Vyre writes by itself (a task card, a notice) is nobody writing: it starts nothing again
  const vyre = { db: hn.ctx.db, now: () => hn.clock.t };
  insertMessage(vyre, threadId, { author: "usr_dana", kind: "system", body: "Task created: dates" });
  insertMessage(vyre, threadId, { author: DRAFTER, kind: "quiet", body: "Connected." });
  await refuses(hn, "chat.helper.start", "validation.bad_input", () =>
    g["chat.helper.start"](hn.agent(INTAKE), { ...input, title: "Fifth" }),
  );
  // a person writing starts the count again, and a person may always start a helper
  insertMessage({ db: hn.ctx.db, now: () => hn.clock.t }, threadId, {
    author: "usr_dana",
    kind: "text",
    body: "go on",
    depth: 0,
  });
  assert.ok((await g["chat.helper.start"](hn.agent(INTAKE), { ...input, title: "After you wrote" })).helper);
  assert.ok((await g["chat.helper.start"](hn.ctx, { ...input, title: "Yours" })).helper);
});

test("handoff opens a linked thread for the other agent and counts the hop", async () => {
  const hn = harness({
    calls: { "settings.get": () => ({ row: { value: 2 } }), "access.agents_can_call.get": () => ({ on: true }) },
  });
  const threadId = await chatOf(hn);
  const input = { threadId, toAgentId: REVIEWER, note: "Please review the draft." };
  const out = await ok(hn, "chat.handoff", input, () => g["chat.handoff"](hn.agent(INTAKE), input));
  assert.equal(out.depth, 1);
  assert.deepEqual(hn.names().sort(), ["agent.handoff", "message.received", "thread.started"]);
  assert.equal(out.thread["parentThreadId"], threadId);
  assert.equal((out.thread["agents"] as Array<Record<string, unknown>>)[0]!["agentId"], REVIEWER);
  assert.deepEqual(hn.named("agent.handoff")[0]!.payload, {
    fromThreadId: threadId,
    toThreadId: out.thread["threadId"],
    fromAgentId: INTAKE,
    toAgentId: REVIEWER,
    depth: 1,
  });

  // an agent's last line makes the next handoff a second hop. That is the limit of 2, where a note wakes nobody, so an agent is refused; a person may still hand it on
  await g["chat.question.ask"](hn.agent(), { threadId, prompt: "Is this plan okay to run?", mode: "free" });
  hn.raw.run("UPDATE chat_message SET depth = 1 WHERE thread = ?", threadId);
  await refuses(hn, "chat.handoff", "validation.precondition_failed", () => g["chat.handoff"](hn.agent(INTAKE), input));
  assert.equal((await g["chat.handoff"](hn.ctx, input)).depth, 2);
  await refuses(hn, "chat.handoff", "validation.precondition_failed", () => g["chat.handoff"](hn.agent(INTAKE), input));
  await refuses(hn, "chat.handoff", "validation.bad_input", () =>
    g["chat.handoff"](hn.agent(INTAKE), { threadId, toAgentId: INTAKE, note: "me" }),
  );
  await refuses(hn, "chat.handoff", "validation.bad_input", () =>
    g["chat.handoff"](hn.agent(INTAKE), { threadId, toAgentId: "usr_dana", note: "x" }),
  );
  await refuses(hn, "chat.handoff", "validation.not_found", () =>
    g["chat.handoff"](hn.agent(INTAKE), { threadId: "thr_none", toAgentId: REVIEWER, note: "x" }),
  );
});

test("handoff: the agent that was handed the work cannot hand it straight back; its last words go back by themselves", async () => {
  const hn = harness({
    calls: { "settings.get": () => ({ row: { value: 8 } }), "access.agents_can_call.get": () => ({ on: true }) },
  });
  const threadId = await chatOf(hn);
  const handed = (await g["chat.handoff"](hn.agent(INTAKE), { threadId, toAgentId: REVIEWER, note: "Please review the draft." })).thread["threadId"] as string;
  await assert.rejects(
    async () => g["chat.handoff"](hn.agent(REVIEWER), { threadId: handed, toAgentId: INTAKE, note: "You do it." }),
    (e: Error) => /go back to them by themselves: answer here instead of handing it back/.test(e.message),
  );
  // a third agent may still be asked
  assert.equal((await g["chat.handoff"](hn.agent(REVIEWER), { threadId: handed, toAgentId: DRAFTER, note: "Check the dates." })).depth, 2);
});

test("handoff: an agent is refused when the other agent has calls from agents turned Off; a person is not asked", async () => {
  const hn = harness({
    calls: { "settings.get": () => ({ row: { value: 2 } }), "access.agents_can_call.get": () => ({ on: false }) },
  });
  const threadId = await chatOf(hn);
  const input = { threadId, toAgentId: REVIEWER, note: "Please review the draft." };
  await refuses(hn, "chat.handoff", "permission.no_grant", () => g["chat.handoff"](hn.agent(INTAKE), input));
  assert.equal(hn.named("agent.handoff").length, 0, "nothing was handed over");
  hn.clear();
  assert.equal((await g["chat.handoff"](hn.ctx, input)).depth, 1, "a person may still hand work on");
  assert.equal(
    hn.callLog.some((c) => c.cap === "access.agents_can_call.get"),
    false,
  );
});
