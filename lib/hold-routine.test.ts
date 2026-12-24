// The question about a routine says when and how often it runs, in words.
import test from "node:test";
import assert from "node:assert/strict";
import { holdSentence, holdTitle } from "./hold-words.ts";
import { cronWords } from "./flow-sentence.ts";
import { cronProblem, nextRuns } from "./routine-cron.ts";

const save = { agentId: "agt_1", title: "Morning numbers", cron: "0 9 * * 1" };

test("the question says when and how often, and the name", () => {
  assert.equal(holdSentence("Keeper", "agents.routine.save", save), "Keeper wants to save a routine that runs every Monday at 9 am UTC: Morning numbers");
  assert.equal(holdTitle("agents.routine.save", save), "Save a routine that runs every Monday at 9 am UTC: Morning numbers");
});

test("a change, another agent's, a pattern with no words and a watcher each say what they are", () => {
  assert.equal(
    holdSentence("Ada", "agents.routine.save", { ...save, routineId: "rtn_1", cron: "*/5 * * * *" }, { routineFor: "Keeper" }),
    "Ada wants to change a routine for Keeper that runs every 5 minutes: Morning numbers",
  );
  assert.match(holdSentence("Ada", "agents.routine.save", { ...save, cron: "0 9 1 3 *" }), /on the schedule 0 9 1 3 \* \(UTC\), at most once a day/);
  assert.match(holdSentence("Ada", "agents.routine.save", { agentId: "agt_1", title: "Triage", kind: "watch" }), /runs when something happens: Triage$/);
});

// Wednesday 23 December 2026, 10:00 UTC
const NOW = Date.UTC(2026, 11, 23, 10, 0);

test("the question shows the next three times it will really run", () => {
  assert.equal(
    holdSentence("Keeper", "agents.routine.save", save, { now: NOW }),
    "Keeper wants to save a routine that runs every Monday at 9 am UTC (next: Mon 28 Dec 9:00, Mon 4 Jan 9:00, Mon 11 Jan 9:00 UTC): Morning numbers",
  );
  assert.match(
    holdSentence("Keeper", "agents.routine.save", { ...save, cron: "*/45 * * * *" }, { now: NOW }),
    /on the schedule \*\/45 \* \* \* \* \(UTC\), at most 48 times a day \(next: Wed 23 Dec 10:45, Wed 23 Dec 11:00, Wed 23 Dec 11:45 UTC\)/,
  );
});

test("the hour is on the routine's own clock, and the next times are on the clock of the person asked", () => {
  const ny = { ...save, tz: "America/New_York" };
  assert.equal(holdTitle("agents.routine.save", ny), "Save a routine that runs every Monday at 9 am Eastern Time: Morning numbers");
  assert.equal(
    holdSentence("Keeper", "agents.routine.save", ny, { now: NOW, zone: "America/New_York" }),
    "Keeper wants to save a routine that runs every Monday at 9 am Eastern Time (next: Mon 28 Dec 9:00, Mon 4 Jan 9:00, Mon 11 Jan 9:00 Eastern Time): Morning numbers",
  );
  assert.match(
    holdSentence("Keeper", "agents.routine.save", ny, { now: NOW, zone: "Asia/Karachi" }),
    /at 9 am Eastern Time \(next: Mon 28 Dec 19:00, Mon 4 Jan 19:00, Mon 11 Jan 19:00 Pakistan Time\)/,
  );
  assert.match(holdSentence("Keeper", "agents.routine.save", ny, { now: NOW }), /11 Jan 9:00 Eastern Time\)/, "no zone known for the person: the routine's own");
});

test("it stays 9 in New York when the clocks change", () => {
  const ny = { ...save, cron: "0 9 * * *", tz: "America/New_York" };
  const next = (now: number, zone?: string) => /next: (.*)\)/.exec(holdSentence("Keeper", "agents.routine.save", ny, { now, ...(zone ? { zone } : {}) }))![1];
  assert.equal(next(Date.UTC(2027, 2, 12, 15), "UTC"), "Sat 13 Mar 14:00, Sun 14 Mar 13:00, Mon 15 Mar 13:00 UTC");
  assert.equal(next(Date.UTC(2027, 2, 12, 15)), "Sat 13 Mar 9:00, Sun 14 Mar 9:00, Mon 15 Mar 9:00 Eastern Time");
  assert.equal(next(Date.UTC(2027, 10, 5, 15), "UTC"), "Sat 6 Nov 13:00, Sun 7 Nov 14:00, Mon 8 Nov 14:00 UTC");
});

test("saved switched off says so and promises no time; hidden characters in the title are shown", () => {
  const off = holdSentence("Keeper", "agents.routine.save", { ...save, enabled: false }, { now: NOW });
  assert.match(off, /\(switched off\)/);
  assert.doesNotMatch(off, /next:/);
  const title = holdSentence("Keeper", "agents.routine.save", { ...save, title: "Send\u202eevil\u200b" });
  assert.doesNotMatch(title, /[\u202e\u200b]/);
  assert.match(title, /202e/i);
});

// "every N" is said only when the gap between two runs is always N
test("every N minutes or hours is said only when it is exactly that", () => {
  const gaps = (cron: string): Set<number> => {
    const at = nextRuns(cron, NOW, 200);
    return new Set(at.slice(1).map((t, i) => (t - at[i]!) / 60_000));
  };
  for (let n = 1; n <= 120; n++) {
    const words = cronWords(`*/${n} * * * *`);
    if (words.startsWith("Every")) assert.deepEqual([...gaps(`*/${n} * * * *`)], [n], words);
    else assert.ok(60 % n !== 0, `${n} minutes has words`);
  }
  for (let n = 1; n <= 48; n++) {
    const words = cronWords(`0 */${n} * * *`);
    if (words.startsWith("Every")) assert.deepEqual([...gaps(`0 */${n} * * *`)], [n * 60], words);
    else assert.ok(24 % n !== 0, `${n} hours has words`);
  }
  assert.equal(cronWords("0 9 31 * *"), "On a schedule, at most once a day");
  assert.equal(cronWords("99 9 * * *"), "On a schedule");
});

test("a schedule that never comes round or is too long to show is refused", () => {
  assert.match(cronProblem("0 9 31 2 *", NOW)!, /never/);
  assert.match(cronProblem(`${Array.from({ length: 40 }, (_, i) => i).join(",")} * * * *`, NOW)!, /too long/);
  assert.equal(cronProblem("0    9  *  *   1", NOW), null, "extra spaces do not count");
  assert.equal(cronProblem("0 9 31 2 *", NOW, false), null, "switched off can be kept");
});

test("29 February is a day that comes, and a time far off says its year", () => {
  assert.equal(cronProblem("0 9 29 2 *", NOW), null);
  assert.match(holdSentence("Ada", "agents.routine.save", { ...save, cron: "0 9 29 2 *" }, { now: NOW }), /next: Tue 29 Feb 2028 9:00, Sun 29 Feb 2032 9:00, Fri 29 Feb 2036 9:00 UTC/);
  assert.match(holdSentence("Ada", "agents.routine.save", { ...save, cron: "0 9 1 3 *" }, { now: NOW }), /next: Mon 1 Mar 2027 9:00, /);
  assert.match(String(cronProblem("0 9 31 2 *", NOW)), /never comes round/);
});

test("the question says which chat a routine posts in or listens to", () => {
  assert.equal(holdSentence("Ada", "agents.routine.save", save, { routineChat: "#ops" }), "Ada wants to save a routine that runs every Monday at 9 am UTC and posts in #ops: Morning numbers");
  assert.match(holdSentence("Ada", "agents.routine.save", { agentId: "agt_1", title: "Triage", kind: "watch" }, { routineChat: "#ops" }), /runs when something is said in #ops: Triage$/);
});
