// One log per chat and agent (team/v1/DESIGN-one-engine.md part 8 item 2, option A): the agent keeps the whole conversation like a colleague in the room, and each person's turn
// is shown only what that person may read. A tool result read for Ana reaches the model in Ben's turn only when Ben may read it himself, asked again as him at each load; a summary
// made from Ana's results stands as one line for him; and each step is paid by the person whose turn it is, on their own account.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession, screenFor, withheldLine, withheldStepLine, SCREEN_MAX } from "../src/engine/loop.ts";
import type { SessionContext } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { createMemoryStore, SHARED } from "../src/engine/store.ts";
import type { LogRow, SessionStore } from "../src/engine/store.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import type { FakeStep, KeyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import type { Recorded } from "../src/drivers/api/testing.ts";
import type { ProviderAdapter } from "../src/drivers/api/types.ts";
import type { StoredMessage } from "../src/turn-engine/types.ts";

const PORTS: ReadonlyArray<{ wire: KeyWire; adapter: ProviderAdapter; model: string }> = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
];

const LOOK: FakeStep = {
  text: ["Let me look."],
  calls: [{ id: "call_1", name: "records_list", input: { type: "lead" } }],
  inputTokens: 100,
  outputTokens: 10,
};
const ANSWER: FakeStep = { text: ["Two leads."], inputTokens: 120, outputTokens: 4 };
const SECRET = "Rivera Holdings, salary 180k";

/** One person's turn on their own account: its own port and fetch, the shared store, and what `may` says they may read. */
async function turn(
  p: (typeof PORTS)[number],
  store: SessionStore,
  asker: string,
  history: StoredMessage[],
  steps: FakeStep[],
  may: (name: string, input: unknown) => boolean,
): Promise<{ requests: Recorded[]; asked: Array<[string, unknown]> }> {
  const f = fakeFetch((_r, n) => keyWire(p.wire, steps[Math.min(n, steps.length - 1)]!));
  const clock = fakeClock();
  const asked: Array<[string, unknown]> = [];
  const context = (): SessionContext => ({
    ...ctx(),
    mayRead: async (name, input) => {
      asked.push([name, input]);
      return may(name, input);
    },
  });
  const port = createKeyPort({ adapter: p.adapter, account: { ref: `#${asker}_Key` }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context, now: () => clock.now(), store }, { ...spec(p.model), asker });
  for await (const e of session.send(turnInput(p.model, history, { asker })))
    if (e.type === "tool_wait") session.sendToolResult("call_1", { ok: true, content: SECRET });
  return { requests: f.requests, asked };
}

const ASK = msg(1, "ana", "Who are the new leads?");
const REPLY = msg(2, "intake", "Let me look.Two leads.", "agent");
const BEN = msg(3, "ben", "What did you find?");

test("Ana's private result and her call never reach the model in Ben's turn; the step stands as one line and the words posted in the chat stand, on every key port", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    await turn(p, store, "ana", [ASK], [LOOK, ANSWER], () => true);
    const ben = await turn(p, store, "ben", [ASK, REPLY, BEN], [ANSWER], () => false);
    const body = JSON.stringify(ben.requests[0]?.body);
    assert.ok(!body.includes("salary 180k"), `${p.wire}: Ana's result is not shown to Ben's model`);
    const said = JSON.stringify((ben.requests[0]?.body as { messages?: unknown; contents?: unknown }).messages ?? (ben.requests[0]?.body as { contents?: unknown }).contents);
    assert.ok(!said.includes("records_list") && !said.includes("lead\""), `${p.wire}: nor the call and its arguments`);
    assert.ok(body.includes("Let me look."), `${p.wire}: the words posted in the chat stand, the chat shows them to everyone`);
    assert.ok(body.includes("Two leads."), p.wire);
    assert.deepEqual(ben.asked, [["records_list", { type: "lead" }]], `${p.wire}: Ben's access was asked for the call Ana's turn made`);
    assert.deepEqual([...store.rows.keys()].map((k) => k.split("|")[2]), [SHARED], `${p.wire}: one log for the chat and agent`);
    // and Ana, back in the chat, still has her own result
    const ana = await turn(p, store, "ana", [ASK, REPLY, BEN, msg(4, "intake", "Two leads.", "agent"), msg(5, "ana", "And the first?")], [ANSWER], () => false);
    assert.ok(JSON.stringify(ana.requests[0]?.body).includes("salary 180k"), `${p.wire}: Ana sees her own result`);
    assert.deepEqual(ana.asked, [], `${p.wire}: her own results are not asked about`);
  }
});

test("a result Ben may read himself reaches the model in his turn", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    await turn(p, store, "ana", [ASK], [LOOK, ANSWER], () => true);
    const ben = await turn(p, store, "ben", [ASK, REPLY, BEN], [ANSWER], () => true);
    assert.ok(JSON.stringify(ben.requests[0]?.body).includes("salary 180k"), p.wire);
  }
});

test("a change of Ben's access between his turns is honoured at the next load, both ways", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    await turn(p, store, "ana", [ASK], [LOOK, ANSWER], () => true);
    let allowed = true;
    const first = await turn(p, store, "ben", [ASK, REPLY, BEN], [ANSWER], () => allowed);
    assert.ok(JSON.stringify(first.requests[0]?.body).includes("salary 180k"), `${p.wire}: allowed`);
    allowed = false; // his share is taken away
    const history = [ASK, REPLY, BEN, msg(4, "intake", "Two leads.", "agent"), msg(5, "ben", "Again?")];
    const second = await turn(p, store, "ben", history, [ANSWER], () => allowed);
    assert.ok(!JSON.stringify(second.requests[0]?.body).includes("salary 180k"), `${p.wire}: taken away`);
    allowed = true; // and given back
    const third = await turn(p, store, "ben", [...history, msg(6, "intake", "Two leads.", "agent"), msg(7, "ben", "Now?")], [ANSWER], () => allowed);
    assert.ok(JSON.stringify(third.requests[0]?.body).includes("salary 180k"), `${p.wire}: given back`);
  }
});

test("who pays is the asker of each step: every step goes out on its asker's own account and the log names them", async () => {
  for (const p of PORTS) {
    const store = createMemoryStore();
    const ana = await turn(p, store, "ana", [ASK], [LOOK, ANSWER], () => true);
    const ben = await turn(p, store, "ben", [ASK, REPLY, BEN], [LOOK, ANSWER], () => true);
    assert.equal(ana.requests.length, 2, `${p.wire}: Ana's two steps on Ana's account`);
    assert.equal(ben.requests.length, 2, `${p.wire}: Ben's two steps on Ben's account`);
    const rows = [...store.rows.values()][0]!;
    const steps = rows.filter((r) => r.kind === "msg" && r.msg.role !== "user").map((r) => (r as { asker?: string }).asker);
    assert.deepEqual(steps, ["ana", "ana", "ana", "ben", "ben", "ben"], `${p.wire}: call, result, answer for each`);
    // Ben's first step carries Ana's whole turn: the agent keeps its context across the people in the room
    const body = JSON.stringify(ben.requests[0]?.body);
    assert.ok(body.includes("Who are the new leads?") && body.includes("What did you find?"), p.wire);
  }
});

test("a summary made from Ana's results stands as one line for Ben, and whole for Ana", async () => {
  const rows: LogRow[] = [
    {
      kind: "mark",
      chatSeq: 3,
      askers: ["ana"],
      base: [
        { role: "user", text: "Earlier in this conversation: Ana's salary list, 180k" },
        { role: "assistant", text: "", calls: [{ id: "c9", name: "records_list", input: {} }] },
        { role: "tool", callId: "c9", name: "records_list", content: "180k", ok: true },
      ],
    },
  ];
  const forBen = await screenFor(rows, "ben", (id) => id, async () => true);
  const text = JSON.stringify(forBen);
  assert.ok(!text.includes("180k"), "nothing of the summary or its results");
  assert.match(text, /shortened while working for ana; that summary is not shown here/);
  const forAna = await screenFor(rows, "ana", (id) => id, async () => false);
  assert.deepEqual(forAna, rows);
});

/** A log of `n` results read in Ana's turns, call i reading target `target(i)`. */
function anasLog(n: number, target: (i: number) => string): LogRow[] {
  const rows: LogRow[] = [];
  for (let i = 0; i < n; i++) {
    rows.push({ kind: "msg", asker: "ana", msg: { role: "assistant", text: "", calls: [{ id: `c${i}`, name: "records_get", input: { recordId: target(i), type: "lead" } }] } });
    rows.push({ kind: "msg", asker: "ana", msg: { role: "tool", callId: `c${i}`, name: "records_get", content: `row ${i}`, ok: true } });
  }
  return rows;
}

test("a load with 500 of Ana's results makes a bounded number of decisions: the newest are asked, the older stand as the line unasked", async () => {
  let asked = 0;
  const out = await screenFor(anasLog(500, (i) => `rec_${i}`), "ben", (id) => id, async () => {
    asked += 1;
    return true;
  });
  assert.equal(asked, SCREEN_MAX);
  const tools = out.filter((r) => r.kind === "msg" && r.msg.role === "tool");
  assert.equal(tools.length, SCREEN_MAX, "the newest results are shown");
  const lines = out.filter((r) => r.kind === "msg" && r.msg.role === "assistant" && r.withheld);
  assert.equal(lines.length, 1, "the older steps stand as one line, with no call and no arguments");
  assert.equal((lines[0] as { msg: { text: string; calls: unknown[] } }).msg.text, withheldStepLine("ana"));
  assert.ok(out.every((r) => r.kind !== "msg" || r.msg.role !== "assistant" || r.withheld || r.msg.calls.length === 1));
});

test("one decision per distinct tool and target for the person, however many rows read it", async () => {
  const seen: string[] = [];
  await screenFor(anasLog(40, (i) => `rec_${i % 3}`), "ben", (id) => id, async (_n, input) => {
    seen.push((input as { recordId: string }).recordId);
    return false;
  });
  assert.deepEqual(seen.sort(), ["rec_0", "rec_1", "rec_2"]);
});

test("Ben's Compact on the shared log: the summary made from Ana's private result is withheld from Ben's next turn, and Ana still has it", async () => {
  const p = PORTS[0]!;
  const store = createMemoryStore();
  // Ana's turn reads her private record; then several more exchanges so there is something to shorten
  await turn(p, store, "ana", [ASK], [LOOK, ANSWER], () => true);
  await turn(p, store, "ben", [ASK, REPLY, BEN], [ANSWER], () => false); // Ben's turn, so the log holds his exchange too
  const history = [ASK, REPLY, BEN, msg(4, "intake", "Two leads.", "agent")];
  // Ben compacts
  const f = fakeFetch(() => keyWire(p.wire, ANSWER));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: p.adapter, account: { ref: "#ben_Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
  // a model-written summary, as a Space with a summarizer has: it takes in whatever the dropped part held, tool results included
  const summarize = async (dropped: readonly { role: string; text?: string; content?: string }[]) => dropped.map((m) => (m.role === "tool" ? m.content : m.text)).join(" ");
  const ben = createLoopSession(port, { context: () => ({ ...ctx(), mayRead: async () => false }), now: () => clock.now(), store, summarize: summarize as never }, { ...spec(p.model), asker: "ben" });
  const got: string[] = [];
  for await (const e of ben.send({ ...turnInput(p.model, history, { asker: "ben" }), trigger: null, compact: { keep: "" } })) got.push(e.type);
  assert.equal(got.at(-1), "done", JSON.stringify(got));
  // Ben's next turn: the summary holds Ana's result, so it stands as one line
  const next = await turn(p, store, "ben", [...history, msg(5, "ben", "And now?")], [ANSWER], () => false);
  assert.ok(JSON.stringify(next.requests[0]?.body).includes("Earlier in this conversation"), "Ben went on from the compacted log");
  assert.ok(!JSON.stringify(next.requests[0]?.body).includes("salary 180k"), "not in Ben's request");
  const ana = await turn(p, store, "ana", [...history, msg(5, "ben", "And now?"), msg(6, "intake", "Two leads.", "agent"), msg(7, "ana", "Mine?")], [ANSWER], () => false);
  assert.ok(JSON.stringify(ana.requests[0]?.body).includes("salary 180k"), "Ana sees the summary whole");
});

test("an assistant step of Ana's turn that quotes her private result in its words reaches Ben as one line, not as words; words posted in the chat stand", async () => {
  const quoting: LogRow[] = [
    { kind: "msg", asker: "ana", msg: { role: "assistant", text: "The record says the balance is 12,400. Now calling the next one.", calls: [{ id: "c1", name: "records_get", input: { recordId: "rec_9", note: "balance 12,400" } }] } },
    { kind: "msg", asker: "ana", msg: { role: "tool", callId: "c1", name: "records_get", content: "balance 12,400", ok: true } },
    { kind: "msg", asker: "ana", msg: { role: "assistant", text: "I checked, all good." , calls: [] } },
    { kind: "msg", asker: "ana", msg: { role: "assistant", text: "Half-formed thought about 12,400", calls: [] } },
  ];
  const posted = (t: string): boolean => "I checked, all good.".includes(t.trim());
  const forBen = await screenFor(quoting, "ben", (id) => id, async () => false, posted);
  const text = JSON.stringify(forBen);
  assert.ok(!text.includes("12,400") && !text.includes("rec_9") && !text.includes("records_get"), "nothing of the result, the call or the words that quoted it");
  assert.ok(text.includes("I checked, all good."), "the posted words stand");
  assert.ok(text.includes(withheldStepLine("ana")));
  const forAna = await screenFor(quoting, "ana", (id) => id, async () => false, posted);
  assert.deepEqual(forAna, quoting, "Ana's own turn is not changed");
  // a step whose results Ben may read stands whole
  const open = await screenFor(quoting.slice(0, 2), "ben", (id) => id, async () => true, posted);
  assert.deepEqual(open, quoting.slice(0, 2));
});

test("a summary mark of another person's turn is one line: nothing from a tail it may carry reaches Ben", async () => {
  const rows: LogRow[] = [{ kind: "mark", chatSeq: 3, askers: ["ana"], base: [{ role: "user", text: "summary" }, { role: "assistant", text: "Ana's private words 180k", calls: [] }] }];
  const text = JSON.stringify(await screenFor(rows, "ben", (id) => id, async () => true));
  assert.ok(!text.includes("180k"));
});

test("a resumed approval row carries Ana's result: Sam's turn reads one line, Ana's own turn reads it whole, a note from a job is the same, and a summary made from either is Ana's", async () => {
  const p = PORTS[0]!;
  const store = createMemoryStore();
  const resumed = { taskId: "tsk_1", callId: "call_9", toolName: "records_get", approved: true, result: { ok: true, content: "approved result PRIVATE-RESUMED" } };
  const ana = await turn(p, store, "ana", [ASK], [ANSWER], () => true);
  void ana;
  // Ana's turn after her approval: the chat rows carry the answer to the call she approved
  const f = fakeFetch(() => keyWire(p.wire, ANSWER));
  const clock = fakeClock();
  const port = createKeyPort({ adapter: p.adapter, account: { ref: "#ana_Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
  const session = createLoopSession(port, { context: () => ctx(), now: () => clock.now(), store }, { ...spec(p.model), asker: "ana" });
  for await (const _ of session.send(turnInput(p.model, [ASK, REPLY, msg(4, "ana", "Go on.")], { asker: "ana", resumed } as never))) void _;
  assert.ok(JSON.stringify(f.requests[0]?.body).includes("PRIVATE-RESUMED"), "Ana reads it");
  const ben = await turn(p, store, "ben", [ASK, REPLY, msg(4, "ana", "Go on."), msg(5, "intake", "Two leads.", "agent"), BEN], [ANSWER], () => true);
  const body = JSON.stringify(ben.requests[0]?.body);
  assert.ok(!body.includes("PRIVATE-RESUMED"), "Ben does not");
  assert.ok(body.includes(withheldLine("ana")), "he reads one line");
  // the same for the rows of an agent's own note, by the one function
  const rows: LogRow[] = [
    { kind: "msg", asker: "ana", fromResult: true, msg: { role: "user", text: "(the job printed PRIVATE-NOTE)" } },
    { kind: "msg", asker: "ben", fromResult: true, msg: { role: "user", text: "(Ben's own result)" } },
  ];
  const forBen = await screenFor(rows, "ben", (id) => id, async () => true);
  assert.ok(!JSON.stringify(forBen).includes("PRIVATE-NOTE") && JSON.stringify(forBen).includes("Ben's own result"));
  assert.ok(forBen[0]!.kind === "msg" && forBen[0]!.withheld === true);
});
