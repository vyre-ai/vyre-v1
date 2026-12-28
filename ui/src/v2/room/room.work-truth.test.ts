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
  assert.deepEqual(q(first.room, "wr-name").map(textOf), ["Helper", "npm test"]);
  assert.deepEqual(q(first.room, "wr-what").map(textOf), ["Reading Harbor.pdf", "Running in the background"]);
  assert.match(textOf(q(first.room, "wr-count")[0] as VNode), /1\.5k tokens/);
  const second = await bootWork();
  assert.equal(textOf(q(second.room, "wr-said")[0] as VNode), textOf(q(first.room, "wr-said")[0] as VNode));
  assert.deepEqual(q(second.room, "wr-name").map(textOf), q(first.room, "wr-name").map(textOf));
  assert.deepEqual(q(second.room, "wr-what").map(textOf), q(first.room, "wr-what").map(textOf));
  assert.equal(textOf(q(second.room, "wr-count")[0] as VNode), textOf(q(first.room, "wr-count")[0] as VNode));
});

test("All done. is said only when the log says done with nothing missing; otherwise the line names what is open", async () => {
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
  assert.equal(textOf(q(room, "wr-done")[0] as VNode), "All done.");
  assert.equal(within(q(room, "wr-done")[0] as VNode, "ok").length, 1);

  await push(raw({ done: false, now: false, missing: [{ kind: "question", text: "Which price?" }], rows: doneRows }));
  assert.equal(textOf(q(room, "wr-done")[0] as VNode), "Not done: a question is still open: Which price.");
  assert.equal(textOf(room.tree()).includes("All done"), false);

  await push(raw({ done: false, now: false, missing: [{ kind: "stopped", text: "Helper" }], rows: [doneRows[0]!, { ...HELPER, state: "stopped", endedAt: 1000 }, doneRows[2]!] }));
  assert.equal(textOf(q(room, "wr-done")[0] as VNode), "Not done: Helper was stopped.");
  assert.deepEqual(q(room, "wr-what").map(textOf).slice(0, 2), ["Worked for 0 sec", "Stopped"]);

  await push(raw({ done: false, now: false, missing: [{ kind: "step", text: "Check the prices" }], rows: [doneRows[0]!, { ...HELPER, state: "failed", endedAt: 1000 }, doneRows[2]!] }));
  assert.equal(textOf(q(room, "wr-done")[0] as VNode), "Not done: a step is not finished: Check the prices.");
  assert.equal(q(room, "wr-what").map(textOf).includes("Failed"), true);

  await push(raw({ done: false, now: true, missing: [], rows: [AGENT, doneRows[1]!, doneRows[2]!] }));
  assert.equal(q(room, "wr-done").length, 0, "a row still working means no end line, even if done were sent");
  assert.equal(textOf(q(room, "wr-said")[0] as VNode), "Sage is checking the prices");

  await room.act("work-side");
  await push(raw({ done: true, now: false, missing: [], rows: doneRows }));
  assert.equal(textOf(within(q(room, "wr-side")[0] as VNode, "wr-done")[0] as VNode), "All done.");
});

test("a new reply takes All done. away at once, before the log is read again", async () => {
  keepDraftsIn(null);
  let on: { frame(f: unknown): void } | null = null;
  const { room, push } = await bootWork({ stream: (h) => (on = h) });
  await push(raw({ done: true, now: false, missing: [], rows: [{ ...AGENT, state: "done", endedAt: 1000 }] }));
  assert.equal(textOf(q(room, "wr-done")[0] as VNode), "All done.");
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
