// What a goal's Activity says: every wake reason has words, a failed turn never prints its code, nothing is cut, and the story can be read back to its start.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LEAD, OWNER, T0, host, labGoal, lead, owner, step, world } from "../fixtures/world.ts";
import { addWait } from "../handlers/life.ts";
import { REASON_WORDS, note, reasonWords, setStatus } from "../projections.ts";
import type { World } from "../fixtures/world.ts";

const claim = (w: World, e: { payload: Record<string, any> }) =>
  w.call("goals.wake_claim", { goalId: e.payload.goalId, wakeId: e.payload.wakeId, attempt: e.payload.attempt }, host); // eslint-disable-line @typescript-eslint/no-explicit-any

test("every reason a wake can carry has words, and none reads as its key", () => {
  const dir = new URL("../handlers/", import.meta.url);
  const reasons = new Set<string>(["retry"]);
  let read = 0;
  let calls = 0;
  for (const f of readdirSync(dir)) {
    const src = readFileSync(new URL(f, dir), "utf8");
    // Read the whole file with its whitespace folded, so the scan does not depend on how Prettier wrapped a call or what the arguments are called.
    const flat = src.replace(/\s+/g, " ");
    for (const call of flat.matchAll(/queueWake\( ?[^,;]+, [^,;]+,([^`;]*?)(?:undefined|`|;)/g)) {
      read++;
      for (const m of call[1]!.matchAll(/(?<!=== )"([a-z_]+)"/g)) reasons.add(m[1]!);
    }
    for (const m of flat.matchAll(/resumeGoal\( ?[^,;]+, [^,;]+, "([a-z_]+)"\)/g)) reasons.add(m[1]!);
    // every call the scan cannot read must fail the test: count every queueWake( except the declaration
    calls += (flat.match(/queueWake\(/g) ?? []).length - (flat.match(/function queueWake\(/g) ?? []).length;
  }
  assert.ok(calls > 0 && read === calls, `the scan read ${read} of ${calls} queueWake calls in the handlers`);
  for (const r of [
    "start",
    "checkin",
    "task_done",
    "task_blocked",
    "task_asked",
    "source_changed",
    "answered",
    "resumed",
    "budget_raised",
    "extended",
    "ended",
    "retry",
  ])
    assert.ok(reasons.has(r), `the scan found ${r}`);
  for (const r of reasons) assert.ok(REASON_WORDS[r], `reason ${r} has no words`);
  assert.equal(reasonWords("checkin,retry"), "it is time for a check-in and the last one got no reply");
  assert.equal(reasonWords("ended"), "the goal ended");
});

test("a failed wake says why in plain words, keeps the code out of the sentence, and shows it only to an admin", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_mine", plan: [step("a", "Remind Lab 7")] }));
  await claim(w, w.woken()[0]!);
  await w.turn("turn.failed", { turnId: "trn_a", threadId: goal.threadId, agentId: LEAD, code: "host_lost" });
  const read = async (who: Parameters<World["call"]>[2]) =>
    (await w.call("goals.activity", { goalId: goal.id }, who)).activity.find(
      (a: { kind: string; text: string }) => a.kind === "wake" && /could not check in/.test(a.text),
    );
  const asOwner = await read(owner);
  assert.match(
    asOwner.tpl ?? asOwner.text,
    /could not check in: the server stopped while this was running\. Trying again in 1 minute\./,
  );
  assert.ok(!/host_lost|\(/.test(asOwner.text), asOwner.text);
  assert.equal(asOwner.data, undefined, "a member never sees the code");
  const asAdmin = await read({ id: "usr_admin", kind: "person", origin: "user" });
  assert.deepEqual([asAdmin.data.code, asAdmin.data.attempt], ["host_lost", 1]);
});

test("a check-in the contract allows is kept whole; an agent's own long words stop at 600 with a mark", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  const full = `${"Registrations rose in every channel. ".repeat(15)}End.`.slice(0, 600);
  await w.call("goals.report", { goalId: goal.id, summary: full }, lead);
  await w.call("goals.pause", { goalId: goal.id, reason: "x".repeat(5000) }, owner);
  const rows = (await w.call("goals.activity", { goalId: goal.id }, owner)).activity;
  assert.equal(rows.find((a: { kind: string }) => a.kind === "report").text, full);
  const paused = rows.find(
    (a: { kind: string; text: string }) => a.kind === "status" && /^Moved from .* to Paused/.test(a.text),
  );
  assert.equal(paused.text.length, 600);
  assert.ok(paused.text.endsWith("…"));
});

test("goals.activity reads a goal's whole story back, page by page, with no row lost at a page edge", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  const ctx = w.ctx(host);
  for (let i = 0; i < 100; i++) {
    if (i % 10 !== 0) w.tick(1000);
    note(ctx, goal.id, "reading", `Reading ${i}`);
  }
  const total = (w.db.all("SELECT COUNT(*) AS n FROM goals_activity WHERE goal_id = ?", goal.id)[0] as { n: number }).n;
  assert.ok(total >= 100);
  const first = (await w.call("goals.get", { goalId: goal.id }, owner)).activity;
  assert.ok(first.length >= 30 && first.length < total, "goals.get shows only the latest rows");
  const seen: string[] = first.map((a: { text: string; at: number }) => `${a.at}:${a.text}`);
  let before = first.at(-1).at;
  for (let guard = 0; guard < 20; guard++) {
    const page = (await w.call("goals.activity", { goalId: goal.id, limit: 30, before }, owner)).activity;
    if (page.length === 0) break;
    seen.push(...page.map((a: { text: string; at: number }) => `${a.at}:${a.text}`));
    before = page.at(-1).at;
  }
  assert.equal(seen.length, total, "every row came back once");
  assert.equal(new Set(seen).size, total);
  assert.ok(
    seen.some((s) => s.endsWith("Reading 0")),
    "the start of the story is there",
  );
  void OWNER;
  void T0;
});

test("the end line and the retrospective are kept up to 2000 characters (rc.26 cut them at 600) and a longer one is cut with a mark", async () => {
  const ended = async (reason: string, key: string): Promise<string> => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", labGoal({ idempotencyKey: key }));
    await w.call("goals.stop", { goalId: goal.id, reason }, owner);
    return (await w.call("goals.activity", { goalId: goal.id }, owner)).activity.find(
      (a: { kind: string }) => a.kind === "ended",
    ).text;
  };
  const mid = await ended("y".repeat(900), "e1");
  assert.ok(
    mid.length > 600 && mid.length < 2000 && !mid.endsWith("…"),
    `a line between 601 and 2000 is kept whole: ${mid.length}`,
  );
  const long = await ended("z".repeat(5000), "e2");
  assert.equal(long.length, 2000);
  assert.ok(long.endsWith("…"));
  const w = world({ count: 10 });
  const { goal } = await w.call(
    "goals.create",
    labGoal({ idempotencyKey: "e3", finish: { kind: "owner", line: "The owner says it is done" } }),
  );
  await w.call("goals.finish", { goalId: goal.id }, owner);
  const retro = "Lessons learned. ".repeat(60);
  await w.call("goals.complete", { goalId: goal.id, retro: { summary: retro, worked: ["a"], didNot: ["b"] } }, lead);
  const row = (await w.call("goals.activity", { goalId: goal.id }, owner)).activity.find(
    (a: { kind: string }) => a.kind === "retro",
  );
  assert.ok(row.text.length > 600 && row.text.includes(retro.trim()), "the retrospective line is not cut at 600");
});

test("a line of the story ends once, never says a state twice, and only a question gets a question mark", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  const ctx = w.ctx(host);
  const g = { ...goal, status: "active", owner: goal.owner, leadAgentId: goal.leadAgentId };
  setStatus(ctx, g, "paused", "Paused.");
  setStatus(ctx, g, "active");
  setStatus(ctx, g, "paused", "The budget is used: 7 turns.");
  addWait(ctx, g, { id: "tsk_u", kind: "unblock", title: "Raise the budget" });
  addWait(ctx, g, { id: "tsk_q", kind: "ask", title: "Which price" });
  const said = (w.db.all("SELECT text FROM goals_activity WHERE goal_id = ?", goal.id) as { text: string }[]).map((r) => r.text);
  const has = (end: string): boolean => said.some((t) => t.endsWith(end));
  assert.ok(has("to Paused."), said.join(" | "));
  assert.ok(has("to Paused: The budget is used: 7 turns."), said.join(" | "));
  assert.ok(has(": Raise the budget."), said.join(" | "));
  assert.ok(has(": Which price?"), said.join(" | "));
  assert.ok(!said.some((t) => t.includes("..") || t.includes("Paused: Paused")), said.join(" | "));
});

test("a number the owner sets by hand is in the history, once for each change", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call(
    "goals.create",
    labGoal({ finish: { kind: "number", line: "3 articles", unit: "articles", target: 3, source: { kind: "manual" } }, plan: [step("a", "Write")] }),
  );
  for (const value of [1, 1, 2]) await w.call("goals.number.set", { goalId: goal.id, value }, owner);
  const got = (await w.call("goals.activity", { goalId: goal.id }, owner)).activity
    .filter((a: { kind: string }) => a.kind === "number")
    .map((a: { text: string }) => a.text);
  assert.equal(got.length, 2, got.join(" | "));
  assert.match(got[1]!, / set the number to 1 of 3 articles\.$/);
  assert.match(got[0]!, / changed the number from 1 to 2 of 3 articles\.$/);
});
