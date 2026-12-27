// The steps of a turn, live and saved, are one list in one shape: a plain sentence, when, how long, how it went. What a step touched goes to the asker alone (F51).
import test from "node:test";
import assert from "node:assert/strict";
import { subagentsOfActivity } from "../apps/app/src/places/chats/crew/model.ts";
import { createTurnStreams } from "../apps/app/src/shell/session/turn-streams.ts";
import { openTurnsStream } from "../ui/src/v2/provider/turns.ts";
import { messageOut } from "../modules/chat/projections.ts";
import type { MessageRec } from "../modules/chat/projections.ts";
import { coalesceLive } from "../modules/engine/live-coalesce.ts";
import type { StreamEvent } from "../modules/engine/handlers/bridge.ts";

type Step = { id: string; say: string; state: string; kind: string; at?: number; ms?: number; more?: string };

const base = { threadId: "thr_1", turnId: "t1", agentId: "agt_x" };

function live() {
  let t = 1_000;
  const out: Array<{ steps?: Step[]; audience?: string }> = [];
  const push = coalesceLive((e) => out.push(e as never), { now: () => t, everyMs: 0 });
  push({ kind: "start", ...base, asker: "usr_alice" } as unknown as StreamEvent);
  return {
    step: (e: Record<string, unknown>) => push({ kind: "step", ...base, ...e } as unknown as StreamEvent),
    end: (state: string, more: Record<string, unknown> = {}) => push({ kind: "end", ...base, state, ...more } as unknown as StreamEvent),
    after: (ms: number) => void (t += ms),
    last: (audience?: string): Step =>
      out.filter((f) => f.steps && (audience === undefined || f.audience === audience)).at(-1)!.steps![0]!,
  };
}

test("a live step says what is happening, then that it happened and how long it took", () => {
  const l = live();
  l.step({ phase: "call", id: "a", name: "files_read" });
  assert.deepEqual([l.last().say, l.last().state, l.last().at, l.last().ms], ["Reading files", "running", 1_000, undefined]);
  l.after(2_500);
  l.step({ phase: "result", id: "a", ok: true });
  assert.deepEqual([l.last().say, l.last().state, l.last().at, l.last().ms], ["Read files", "done", 1_000, 2_500]);
  assert.equal(l.last().kind, "tool");
});

test("what a live step touched is told to the asker alone", () => {
  const l = live();
  l.step({ phase: "call", id: "a", name: "files_read" });
  l.step({ phase: "input", id: "a", detail: "private/alice-bank.txt" });
  assert.equal(l.last("asker").say, "Reading alice-bank.txt");
  assert.equal(l.last("asker").more, "private/alice-bank.txt");
  assert.equal(JSON.stringify(l.last("others")).includes("alice-bank"), false);
  l.step({ phase: "result", id: "a", ok: true });
  assert.equal(l.last("asker").say, "Read alice-bank.txt");
  assert.equal(l.last("others").say, "Read files");
  assert.equal(JSON.stringify(l.last("others")).includes("alice-bank"), false);
});

test("a step still open when the turn is cancelled is stopped, not left running", () => {
  const l = live();
  l.step({ phase: "call", id: "a", name: "Bash" });
  l.end("cancelled");
  assert.equal(l.last().state, "stopped");
});

const reply = {
  id: "msg_1", thread: "thr_1", seq: 1, author: "agt_x", kind: "agent", body: "Done.", askedBy: "usr_alice", depth: 0, attachments: [], reactions: [], pinned: false, createdAt: 1,
  blocks: [
    { type: "tool_call", v: 1, id: "b1", data: { id: "x1", name: "files_read", at: 5_000, label: "alice-bank.txt" } },
    { type: "tool_result", v: 1, id: "b2", data: { id: "x1", ok: true, name: "files_read", ms: 2_100, secs: 2 } },
    { type: "tool_call", v: 1, id: "b3", data: { id: "x2", name: "Bash", at: 7_200 } },
  ],
} as unknown as MessageRec;

test("a saved reply carries the same steps, whole for the asker and plain for everyone else", () => {
  const mine = (messageOut(reply, 0, "usr_alice") as { steps: Step[] }).steps;
  assert.deepEqual(mine, [
    { id: "x1", at: 5_000, ms: 2_100, say: "Read alice-bank.txt", state: "done", kind: "tool" },
    { id: "x2", at: 7_200, say: "Running a command", state: "stopped", kind: "tool" },
  ]);
  const theirs = messageOut(reply, 0, "usr_bob");
  assert.equal(JSON.stringify(theirs).includes("alice-bank"), false);
  assert.deepEqual((theirs as { steps: Step[] }).steps[0], { id: "x1", at: 5_000, ms: 2_100, say: "Read files", state: "done", kind: "tool" });
});

test("a reply with no steps has no list", () => {
  assert.equal("steps" in messageOut({ ...reply, blocks: [] }, 0, "usr_alice"), false);
});

test("a step that waits for a person reads as waiting, live and after a reload, and not one cut off by a full plan", () => {
  const l = live();
  l.step({ phase: "call", id: "a", name: "Bash" });
  l.end("waiting", { parked: true });
  assert.equal(l.last().state, "waiting");
  const held = live();
  held.step({ phase: "call", id: "a", name: "Bash" });
  held.end("waiting");
  assert.equal(held.last().state, "stopped");
  const parked = { ...reply, blocks: [reply.blocks![2], { type: "turn_status", v: 1, id: "b4", data: { state: "waiting", taskId: "tsk_1" } }] } as unknown as MessageRec;
  assert.equal((messageOut(parked, 0, "usr_alice") as { steps: Step[] }).steps[0]!.state, "waiting");
});

test("the counts of a test run are told to the asker alone", () => {
  const ran = { ...reply, blocks: [{ type: "tool_call", v: 1, id: "b1", data: { id: "x1", name: "Bash", ran: "12 passing" } }, { type: "tool_result", v: 1, id: "b2", data: { id: "x1", ok: true, name: "Bash" } }] } as unknown as MessageRec;
  assert.equal((messageOut(ran, 0, "usr_alice") as { steps: Step[] }).steps[0]!.say, "Ran the tests: 12 passing");
  const theirs = messageOut(ran, 0, "usr_bob") as { steps: Step[] };
  assert.equal(theirs.steps[0]!.say, "Ran a command");
  assert.equal(JSON.stringify(theirs.steps).includes("12 passing"), false);
});

test("looking for a tool is said in plain words, also when it is done", () => {
  const l = live();
  l.step({ phase: "call", id: "a", name: "tool_search" });
  assert.equal(l.last().say, "Looking for the right tool");
  l.step({ phase: "result", id: "a", ok: true });
  assert.equal(l.last().say, "Looked for the right tool");
});

test("a step that handed work to a helper says who helped, to everyone, and the job only to the asker", () => {
  const l = live();
  l.step({ phase: "call", id: "a", name: "Agent" });
  l.step({ phase: "input", id: "a", detail: "Count the Northwind invoices" });
  for (const who of ["asker", "others"]) assert.deepEqual(l.last(who).by, { name: "Helper" });
  assert.equal(l.last("asker").more, "Count the Northwind invoices");
  assert.equal(JSON.stringify(l.last("others")).includes("Northwind"), false);
  l.step({ phase: "result", id: "a", ok: true });
  assert.equal(l.last("asker").say, "Worked with a helper");
});

test("after a reload a helper step still says who helped, and an ordinary step says nobody", () => {
  const msg = { ...reply, blocks: [
    { type: "tool_call", v: 1, id: "b1", data: { id: "x1", name: "mcp__vyre__crew_start", at: 5_000 } },
    { type: "tool_call", v: 1, id: "b2", data: { id: "x2", name: "files_read", at: 6_000 } },
  ] };
  const steps = (messageOut(msg as unknown as MessageRec, 1, "usr_bob") as unknown as { steps: Array<{ by?: unknown; say: string }> }).steps;
  assert.deepEqual(steps[0]!.by, { name: "Helper" });
  assert.equal(steps[1]!.by, undefined);
});

test("live: the screen is told a helper had the step and that it waits for a yes, and a job handed to a teammate adds no helper row", () => {
  const screen = createTurnStreams();
  const got: Array<{ type: string; steps?: Array<Record<string, unknown>> }> = [];
  openTurnsStream(screen, "thr_1", { frame: (f) => void got.push(f as never), state() {} });
  const push = coalesceLive((e) => screen.onFrame({ t: "turn", turn: (e as { turnId: string }).turnId, delta: e } as never), { everyMs: 0 });
  const base = { threadId: "thr_1", turnId: "t1", agentId: "agt" };
  push({ kind: "start", ...base, asker: "usr_a" } as never);
  push({ kind: "step", ...base, phase: "call", id: "a", name: "mcp__vyre__crew_start" } as never);
  push({ kind: "end", ...base, state: "waiting", parked: true } as never);

  const step = got.filter((g) => g.type === "step").at(-1)!.steps![0]!;
  assert.deepEqual(step["by"], { name: "Helper" });
  assert.equal(step["state"], "waiting");
  const turn = screen.turnsOf("thr_1")[0]!;
  const rows = subagentsOfActivity(turn, screen.activityOf("turn:t1")!.get()!, (n) => n, 0, false);
  assert.deepEqual(rows, [], "its card is in the chat; a second row would be a helper that does not exist");
});
