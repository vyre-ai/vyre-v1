// What stands beside the chat is always true: rows and numbers come from the log, "All done." waits for the log to agree, an unreachable server says so, and a second person sees only what is theirs.
import test from "node:test";
import assert from "node:assert/strict";
import { keepDraftsIn } from "../kept-words.ts";
import { DataError } from "../provider/types.ts";
import { createSampleData } from "./sample.ts";
import { findAll, textOf, type VNode } from "./vnode.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Crew } from "./queries.ts";
import { boot, q, settle } from "./test-boot.ts";
import { POLL_MS } from "./watches.ts";
import { AWAY_WORD } from "./work-truth.ts";

const AGENT = { kind: "agent", id: "a1", agentId: "sage", name: "Sage", state: "working", step: "Checking the prices", startedAt: 900, tokensIn: 1000, tokensOut: 500 };
const HELPER = { kind: "helper", id: "h1", agentId: "sage", name: "Read the contracts", state: "working", step: "Reading Harbor.pdf", startedAt: 900 };
const COMMAND = { kind: "command", id: "c1", name: "npm test", state: "working", startedAt: 900 };

const raw = (more: Record<string, unknown> = {}) => ({
  at: 1000,
  now: true,
  done: false,
  missing: [{ kind: "working", text: "Sage" }],
  rows: [AGENT, HELPER, COMMAND],
  plan: [],
  ...more,
});

const within = (v: VNode, c: string): VNode[] => findAll(v, (n) => String(n.cls ?? "").split(" ").includes(c));

/** What the side says is still missing, then shut again. */
async function missing(room: Awaited<ReturnType<typeof boot>>["room"]): Promise<string[]> {
  await room.act("work-side");
  const got = q(room, "wr-miss").map(textOf);
  await room.act("work-close");
  return got;
}

async function bootWork(opts: { work?: unknown; fail?: boolean; crew?: Crew | null; stream?: (h: { frame(f: unknown): void }) => void } = {}) {
  const sample = createSampleData();
  let current: unknown = opts.work === undefined ? raw() : opts.work;
  let fail = !!opts.fail;
  let pushed: ((v: unknown) => void) | null = null;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    ...(opts.stream ? { stream: (_name: string, _input: unknown, h: { frame(f: unknown): void }) => (opts.stream!(h), { send() {}, close() {} }) } : {}),
    get: async (name, i) => {
      if (name === "room.work") {
        if (fail) throw new DataError("The server could not be reached.", "network");
        return current;
      }
      if (name === "room.crew") return opts.crew ?? sample.data.get(name, i);
      return sample.data.get(name, i);
    },
    watch: (name, input, on) => {
      if (name === "room.work") {
        pushed = on;
        return () => {
          pushed = null;
        };
      }
      return sample.data.watch(name, input, on);
    },
  };
  const got = await boot({ data });
  await settle();
  return {
    ...got,
    push: async (w: unknown): Promise<void> => {
      current = w;
      pushed?.(w);
      await settle();
    },
    setFail: (v: boolean): void => {
      fail = v;
    },
  };
}

test("every row and number comes from the log, and a reload shows the same picture", async () => {
  keepDraftsIn(null);
  const first = await bootWork();
  assert.equal(textOf(q(first.room, "wr-said")[0] as VNode), "Sage is checking the prices");
  assert.deepEqual(q(first.room, "wr-name").map(textOf), ["Read the contracts", "npm test"]);
  assert.deepEqual(q(first.room, "wr-what").map(textOf), ["Reading Harbor.pdf", "Running in the background"]);
  assert.match(textOf(q(first.room, "wr-count")[0] as VNode), /^(?!.*tokens)/);
  const second = await bootWork();
  assert.equal(textOf(q(second.room, "wr-said")[0] as VNode), textOf(q(first.room, "wr-said")[0] as VNode));
  assert.deepEqual(q(second.room, "wr-name").map(textOf), q(first.room, "wr-name").map(textOf));
  assert.deepEqual(q(second.room, "wr-what").map(textOf), q(first.room, "wr-what").map(textOf));
  assert.equal(textOf(q(second.room, "wr-count")[0] as VNode), textOf(q(first.room, "wr-count")[0] as VNode));
});

test("All done. is said only when the log says done with nothing missing; what is open stays out of the chat and stands in the side", async () => {
  keepDraftsIn(null);
  const { room, push } = await bootWork();
  assert.equal(q(room, "wr-done").length, 0, "while Sage works there is no end line");
  assert.equal(textOf(room.tree()).includes("All done"), false);

  const doneRows = [
    { ...AGENT, state: "done", endedAt: 1000 },
    { ...HELPER, state: "done", endedAt: 1000 },
    { ...COMMAND, state: "done", endedAt: 1000 },
  ];
  await push(raw({ done: true, now: false, missing: [], rows: doneRows }));
  assert.equal(textOf(q(room, "wr-done")[0] as VNode), "All done: Read the contracts and npm test.");
  assert.equal(within(q(room, "wr-done")[0] as VNode, "ok").length, 1);

  await push(raw({ done: false, now: false, missing: [{ kind: "question", text: "Which price?" }], rows: doneRows }));
  assert.equal(q(room, "wr-done").length, 0, "the chat does not say it");
  assert.deepEqual(await missing(room), ["A question is still open: Which price?"]);
  assert.equal(textOf(room.tree()).includes("All done"), false);

  await push(raw({ done: false, now: false, missing: [{ kind: "stopped", text: "Helper" }], rows: [doneRows[0]!, { ...HELPER, state: "stopped", endedAt: 1000 }, doneRows[2]!] }));
  assert.equal(q(room, "wr-done").length, 0, "the chat does not say it");
  assert.deepEqual(await missing(room), ["Helper was stopped"]);
  // finished ones stand as one line under the chat and open in the side
  assert.equal(q(room, "wr-fin").length, 1);
  await room.act("work-side");
  await room.act("row-unfold", { id: "finished" });
  assert.deepEqual(q(room, "wr-what").map(textOf).slice(0, 2), ["Worked for 0 sec", "Stopped"]);

  await room.act("work-close");

  await push(raw({ done: false, now: false, missing: [{ kind: "step", text: "Check the prices" }], rows: [doneRows[0]!, { ...HELPER, state: "failed", endedAt: 1000 }, doneRows[2]!] }));
  assert.equal(q(room, "wr-done").length, 0, "the chat does not say it");
  assert.deepEqual(await missing(room), ["Check the prices"]);
  await room.act("work-side");
  assert.equal(q(room, "wr-what").map(textOf).includes("Failed"), true);
  await room.act("work-close");

  await push(raw({ done: false, now: true, missing: [], rows: [AGENT, doneRows[1]!, doneRows[2]!] }));
  assert.equal(q(room, "wr-done").length, 0, "a row still working means no end line, even if done were sent");
  assert.equal(textOf(q(room, "wr-said")[0] as VNode), "Sage is checking the prices");

  await room.act("work-side");
  await push(raw({ done: true, now: false, missing: [], rows: doneRows }));
  assert.equal(textOf(within(q(room, "wr-side")[0] as VNode, "wr-done")[0] as VNode), "All done: Read the contracts and npm test.");
});

test("a new reply takes All done. away at once, before the log is read again", async () => {
  keepDraftsIn(null);
  let on: { frame(f: unknown): void } | null = null;
  const { room, push } = await bootWork({ stream: (h) => (on = h) });
  await push(raw({ done: true, now: false, missing: [], rows: [{ ...AGENT, state: "done", endedAt: 1000 }, { ...COMMAND, state: "done", endedAt: 1000 }] }));
  assert.equal(textOf(q(room, "wr-done")[0] as VNode), "All done: npm test.");
  (on as unknown as { frame(f: unknown): void }).frame({ type: "start", turnId: "t9", agentId: "mira" });
  assert.equal(q(room, "wr-done").length, 0, "an agent is at work, so nothing says it is all done");
  assert.match(textOf(room.tree()), /Mira is thinking/);
});

test("a cut connection says so within one tick and nothing keeps working that may be dead; the answer clears it", async () => {
  keepDraftsIn(null);
  const { room, clock, setFail } = await bootWork();
  assert.equal(textOf(q(room, "wr-said")[0] as VNode), "Sage is checking the prices");
  await room.act("work-side");
  assert.match(textOf(q(room, "wr-title")[0] as VNode), /Sage is checking the prices/);
  setFail(true);
  clock.advance(POLL_MS);
  await settle();
  assert.equal(textOf(q(room, "wr-away")[0] as VNode), AWAY_WORD);
  assert.equal(within(room.tree(), "wr-shine").length, 0, "nothing shines as if it were working");
  assert.equal(within(room.tree(), "wr-sign").length, 0);
  assert.equal(q(room, "wk-time").length, 0, "no clock keeps ticking");
  assert.equal(textOf(room.tree()).includes("is checking the prices"), false, "the dead line is not repeated as working");
  assert.deepEqual(q(room, "wr-what").map(textOf), ["Not known", "Not known"]);
  assert.equal(findAll(room.tree(), (n) => n.act === "work-stop").length, 0, "no Stop for what may already be dead");
  assert.equal(textOf(q(room, "wr-title")[0] as VNode), "Sage: not known", "the side heading does not keep saying it works");

  setFail(false);
  clock.advance(POLL_MS);
  await settle();
  assert.equal(q(room, "wr-away").length, 0);
  assert.equal(textOf(q(room, "wr-said")[0] as VNode), "Sage is checking the prices");
});

test("a second person sees no account name, no cost and nothing they may not open", async () => {
  keepDraftsIn(null);
  const theirs = raw({
    rows: [
      { ...AGENT, costMicros: 999999, account: "Work account", tokensIn: 0, tokensOut: 0 },
      { ...HELPER, costMicros: 250000, account: "Other account" },
      { ...COMMAND, costMicros: 100000 },
    ],
  });
  const { room } = await bootWork({ work: theirs, crew: { total: 0, done: 0, working: 0, needs: 0, members: [] } });
  const side = () => {
    const work = room.tree();
    return textOf(work);
  };
  const wr = q(room, "wr")[0] as VNode;
  const text = textOf(wr);
  assert.equal(/\$|cost|account|billing|invoice/i.test(text), false, "no account name and no cost stands beside the chat");
  assert.equal(text.includes("999999"), false);
  // the helper's chat is not the reader's to open: the row offers no way in
  await room.act("row-unfold", { id: "h1" });
  const opened = q(room, "wr-in")[0] as VNode;
  assert.equal(findAll(opened, (n) => n.act === "thread").length, 0);
  assert.equal(textOf(opened).includes("Open its chat"), false);
  await room.act("work-side");
  assert.equal(/\$|cost|account|billing|invoice/i.test(textOf(q(room, "wr-side")[0] as VNode)), false);
  assert.ok(side().length > 0);
});

const HELPERS = [1, 2, 3].map((n) => ({ kind: "helper", id: "f" + n, agentId: "sage", name: n === 3 ? "Helper" : "Read contract " + n, state: "done", startedAt: 900, endedAt: 901 }));

test("finished helpers are one quiet line, and only who works now has a row", async () => {
  keepDraftsIn(null);
  const { room, push } = await bootWork();
  await push(raw({ rows: [AGENT, HELPER, ...HELPERS] }));
  assert.deepEqual(q(room, "wr-name").map(textOf), ["Read the contracts"], "a helper is called by what it was asked to do");
  assert.equal(textOf(q(room, "wr-fin")[0] as VNode), "3 helpers finished");
  await push(raw({ done: true, now: false, missing: [], rows: [{ ...AGENT, state: "done", endedAt: 1000 }, ...HELPERS] }));
  assert.equal(q(room, "wr-item").length, 0, "nobody works: no card");
  assert.equal(q(room, "wr-fin").length, 1);
});

test("the quiet line never calls a failed or stopped helper finished", async () => {
  keepDraftsIn(null);
  const { room, push } = await bootWork();
  const line = async (...states: string[]) => {
    await push(raw({ rows: [AGENT, ...states.map((state, n) => ({ ...HELPERS[n], state }))] }));
    return textOf(q(room, "wr-fin")[0] as VNode);
  };
  assert.equal(await line("failed"), "Read contract 1 failed");
  assert.equal(await line("failed", "failed"), "Read contract 1 and Read contract 2 failed");
  assert.equal(await line("done", "done", "failed"), "2 helpers finished, 1 failed");
  assert.equal(await line("failed", "stopped"), "Read contract 1 failed, Read contract 2 stopped");
});

test("in the side the finished ones are folded and open on a press", async () => {
  keepDraftsIn(null);
  const { room, push } = await bootWork();
  await room.act("work-side");
  await push(raw({ rows: [AGENT, ...HELPERS] }));
  const side = (): VNode => q(room, "wr-side")[0] as VNode;
  assert.equal(within(side(), "wr-item").length, 0);
  await room.act("row-unfold", { id: "finished" });
  assert.deepEqual(within(side(), "wr-name").map(textOf), ["Read contract 1", "Read contract 2", "Helper"]);
});

test("while a card asks, the row that says the same is not above it", async () => {
  keepDraftsIn(null);
  const { room, push } = await bootWork();
  const waiting = raw({ now: false, missing: [], rows: [{ ...AGENT, state: "needs_you" }] });
  room.state.view!.messages = room.state.view!.messages.filter((m) => m.k !== "ask");
  await push(waiting);
  assert.equal(textOf(q(room, "wr-said")[0] as VNode), "Sage is waiting for you");
  room.state.view!.messages.push({ k: "ask", id: "q1", by: "sage", question: "Which price?", what: "", yes: "Yes", no: "No" } as never);
  await push(structuredClone(waiting));
  assert.equal(q(room, "wr-said").length + q(room, "wr-name").length, 0);
});

test("while it waits for a sign-in the line stays beside the card, says for what, and its clock stands still", async () => {
  keepDraftsIn(null);
  const { room, push, clock } = await bootWork();
  const answer = { workedMs: 65_000, tokensIn: 3_400_000, tokensOut: 1200, cachedIn: 3_100_000 };
  room.state.view!.messages.push({ k: "ask", id: "q1", by: "sage", question: "Sign in", what: "", yes: "Yes", no: "No" } as never);
  await push(raw({ missing: [], rows: [{ ...AGENT, state: "needs_you", waitsFor: { kind: "signin", site: "example.com" }, answer }] }));
  const count = (): string => textOf(q(room, "wr-count")[0] as VNode);
  assert.equal(textOf(q(room, "wr-said")[0] as VNode), "Sage is waiting for you to sign in to example.com");
  assert.equal(count(), "1 min, 1.2k tokens");
  clock.advance(POLL_MS);
  await settle();
  assert.equal(count(), "1 min, 1.2k tokens");
  assert.equal(q(room, "wk-time").length, 0);
});

test("while it works the clock runs on from the time worked, not from the first start of the evening", async () => {
  keepDraftsIn(null);
  const { room, push } = await bootWork();
  await push(raw({ at: 14_400_000, rows: [{ ...AGENT, startedAt: 1, answer: { workedMs: 60_000, tokensIn: 9000, tokensOut: 840 } }] }));
  const time = q(room, "wk-time")[0] as VNode;
  assert.equal(time.data?.["began"], String(14_400_000 - 60_000));
  assert.match(textOf(q(room, "wr-count")[0] as VNode), /, 840 tokens$/);
});

test("the line shows no number that was not counted for this answer, and Stop stands only in the box", async () => {
  keepDraftsIn(null);
  let on: { frame(f: unknown): void } | null = null;
  const { room, push } = await bootWork({ stream: (h) => (on = h) });
  (on as unknown as { frame(f: unknown): void }).frame({ type: "start", turnId: "t9", agentId: "sage", began: Date.now() - 5000 });
  await push(raw({ rows: [{ ...AGENT, startedAt: 1 }] }));
  assert.doesNotMatch(textOf(q(room, "wr-count")[0] as VNode), /token/);
  assert.doesNotMatch(textOf(q(room, "wr-count")[0] as VNode), / h |min/, "the time is this answer, not every answer before it");
  await room.act("row-unfold", { id: "a1" });
  assert.equal(within(q(room, "wr-in")[0] as VNode, "wr-act").map(textOf).includes("Stop"), false);
  assert.equal(q(room, "send").filter((n) => String(n.cls).includes("stop")).length, 1);
});

test("the quiet line says who finished, by name", async () => {
  keepDraftsIn(null);
  const { room, push } = await bootWork();
  const line = async (...rows: Record<string, unknown>[]) => {
    await push(raw({ rows: [AGENT, ...rows] }));
    return textOf(q(room, "wr-fin")[0] as VNode);
  };
  const read = { ...HELPER, state: "done" };
  assert.equal(await line(read), "Read the contracts finished");
  assert.equal(await line(read, { ...COMMAND, state: "done" }), "Read the contracts and npm test finished");
  assert.equal(await line({ ...COMMAND, state: "failed" }), "npm test failed");
});

test("an agent stopped at a card says it is waiting for you: no dots, no clock, until it moves on", async () => {
  keepDraftsIn(null);
  let on: { frame(f: unknown): void } | null = null;
  const { room, push } = await bootWork({ stream: (h) => (on = h) });
  const send = (f: unknown): void => (on as unknown as { frame(f: unknown): void }).frame(f);
  send({ type: "start", turnId: "t9", agentId: "sage" });
  send({ type: "step", turnId: "t9", agentId: "sage", steps: [{ id: "s1", name: "Bash", say: "Running a command", state: "live", at: 900 }] });
  await push(raw({ rows: [AGENT] }));
  const said = (): string => textOf(q(room, "wr-said")[0] as VNode);
  assert.match(said(), /Sage is/);
  assert.equal(q(room, "dots").length > 0, true);
  room.state.view!.messages = [...room.state.view!.messages.filter((m) => m.k !== "ask"), { k: "ask", id: "ask:t1", day: "", at: "", ts: 950, by: "sage", question: "Waiting for your OK", what: "", yes: "Allow", no: "Don\x27t allow", task: "t1" }];
  assert.equal(said(), "Sage is waiting for you");
  assert.equal(q(room, "dots").length, 0);
  send({ type: "step", turnId: "t9", agentId: "sage", steps: [{ id: "s1", name: "Bash", say: "Ran a command", state: "done", at: 900 }, { id: "s2", name: "Read", say: "Reading a file", state: "live", at: 960 }] });
  assert.doesNotMatch(said(), /waiting for you/);
});
