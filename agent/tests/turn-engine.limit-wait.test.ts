// Work an account limit stopped waits and goes on by itself (thread j5p93vap): the row stays queued with a time before which it does not start, nothing is lost and nothing is done twice.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, createMemoryLeases, createMemoryQueue, scriptedProvider } from "../src/turn-engine/index.ts";
import { createMemoryJournal } from "../src/turn-engine/journal.ts";
import type { DriverEvent, EngineAgent, OpenThread } from "../src/turn-engine/index.ts";
import { manualClock } from "../src/turn-engine/harness.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const person = (id: string) => ({ kind: "person" as const, id });
const agents = (): EngineAgent[] => [{ id: "intake", mode: "lead" }];
const thread = (kind: OpenThread["kind"] = "chat"): OpenThread => ({
  id: "T",
  kind,
  starter: "dana",
  agents: agents(),
});
const ok: DriverEvent[] = [
  { type: "text", text: "Done." },
  { type: "usage", inputTokens: 10, outputTokens: 2 },
  { type: "done" },
];
const full = (resetsAt?: number): DriverEvent => ({
  type: "error",
  code: "provider.rate_limited",
  message: "the plan is full",
  ...(resetsAt === undefined ? {} : { resetsAt }),
});

type Script = (n: number, now: number) => DriverEvent[];
/** One set of saved rows, and as many servers as the test starts on them. `script` is asked with the number of the try, from 1. */
function world(script: Script, atEnd?: (e: ReturnType<typeof createTurnEngine>, t: { id: string }) => Promise<void>) {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const journal = createMemoryJournal();
  const ran: string[] = [];
  const hung = new Set<number>();
  let tries = 0;
  let hangAfterMail = false;
  const start = (
    holder: string,
    kind: OpenThread["kind"] = "chat",
    more: Partial<Parameters<typeof createTurnEngine>[0]> = {},
  ) => {
    let mine = 0;
    const p = scriptedProvider({
      script: () => script((mine = ++tries), clock.now()),
      // a try whose server died: it never says another word
      beforeEvent: () => (hung.has(mine) ? new Promise<void>(() => {}) : undefined),
    });
    const engine = createTurnEngine({
      holder,
      openSession: p.openSession,
      queue,
      leases,
      journal,
      now: clock.now,
      toolSafety: (n) => (n.startsWith("read_") ? "read" : "unsafe"),
      lostTurn: (row) => row.turnId ?? "none",
      callTool: async (c) => {
        ran.push(c.name);
        if (c.name === "send_email" && hangAfterMail) hung.add(tries);
        return { ok: true, content: { sent: true } };
      },
      onTurnStart: async () => undefined,
      onTurnEnd: async (t) => atEnd?.(engine, t),
      ...more,
    });
    engine.openThread(thread(kind));
    const notice = (i: number): string =>
      String((p.sessions[i]?.inputs[0] as { notice?: string } | undefined)?.notice ?? "");
    const look = (ms: number): void => {
      clock.advance(ms);
      engine.recover("T"); // what the server's clock does: take the chat back if nobody has it, then look for due work
      engine.kick("T");
    };
    const later = async (ms: number): Promise<void> => {
      look(ms);
      await engine.idle("T");
    };
    /** The try with this number has begun and said nothing: its server is dead from here on. */
    const dies = async (n: number): Promise<void> => {
      for (let i = 0; i < 5000 && !(tries === n && hung.has(n) && p.sessions.at(-1)?.inputs.length); i++)
        await Promise.resolve();
      assert.equal(tries, n, "the try began");
    };
    return { engine, p, notice, look, later, dies };
  };
  const failed = (e: ReturnType<typeof start>["engine"]) =>
    e.events("T").filter((x) => x.type === "turn.failed") as Array<{ code: string; waits?: number }>;
  const mailThenDie = (): void => void (hangAfterMail = true);
  return { clock, queue, journal, ran, hung, mailThenDie, start, failed, tries: () => tries };
}
const say = (e: { receive: (m: never) => unknown }, body = "Update the prices", id = "dana"): void =>
  void e.receive({ threadId: "T", author: person(id), body } as never);

test("a message a full plan refused waits until the plan is free, and is then answered without anybody writing again", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + 2 * HOUR)] : ok));
  const s = w.start("host:a");
  const free = w.clock.now() + 2 * HOUR;
  say(s.engine);
  await s.engine.idle("T");
  assert.equal(w.queue.list("T")[0]!.state, "queued");
  assert.equal(w.queue.list("T")[0]!.heldUntil, free);
  assert.deepEqual(
    w.failed(s.engine).map((f) => f.waits),
    [free],
    "the chat is told that it waits, and until when",
  );
  await s.later(HOUR);
  assert.equal(w.tries(), 1, "not a minute early");
  await s.later(HOUR);
  assert.equal(w.tries(), 2);
  assert.equal(s.engine.turns("T").at(-1)?.state, "completed");
  assert.equal(w.queue.list("T")[0]!.state, "done");
});

for (const what of ["handed-over work", "a routine"] as const)
  test(`${what} a full plan refused goes on by itself`, async () => {
    const w = world((n, now) => (n === 1 ? [full(now + HOUR)] : ok));
    const s = w.start("host:a", what === "a routine" ? "chat" : "task");
    s.engine.wake("T", "intake", what === "a routine" ? { about: "test", routine: true, from: "dana" } : { about: "test", from: "dana" });
    await s.engine.idle("T");
    assert.equal(w.queue.list("T")[0]!.state, "queued");
    await s.later(HOUR);
    assert.equal(w.queue.list("T")[0]!.state, "done");
    assert.equal(w.queue.list("T").length, 1, "the same work, not a second copy of it");
  });

test("a server that starts again while work waits keeps the wait, and does the work when it is due", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + 2 * HOUR)] : ok));
  const a = w.start("host:a");
  say(a.engine);
  await a.engine.idle("T");
  w.clock.advance(HOUR);
  const b = w.start("host:b");
  await b.later(0);
  assert.equal(w.tries(), 1, "a restart is not a reason to start early");
  await b.later(HOUR);
  assert.equal(w.tries(), 2);
  assert.equal(b.engine.turns("T").at(-1)?.state, "completed");
});

test("Stop ends work that waits: it does not start when the plan is free", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + HOUR)] : ok));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  await s.engine.stop("T", { by: { id: "dana", kind: "person" } });
  assert.equal(w.queue.list("T")[0]!.state, "cancelled");
  await s.later(2 * HOUR);
  assert.equal(w.tries(), 1);
});

test("a wake that is made again by its own clock does not wait too, so it never runs twice", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + HOUR)] : ok));
  const s = w.start("host:a");
  s.engine.wake("T", "intake", { about: "test", from: "dana", ownClock: true });
  await s.engine.idle("T");
  assert.equal(w.queue.list("T")[0]!.state, "done");
  assert.equal(w.failed(s.engine)[0]!.waits, undefined);
  await s.later(2 * HOUR);
  assert.equal(w.tries(), 1);
});

const mid = (now: number): DriverEvent[] => [
  { type: "tool_call", id: "c1", name: "send_email", input: { to: "a@b.example" } },
  full(now + HOUR),
];

test("a limit in the middle of work: the work goes on, is told what is done, and does not do it again", async () => {
  const w = world((n, now) => (n === 1 ? mid(now) : ok));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  await s.later(HOUR);
  assert.equal(w.tries(), 2);
  assert.deepEqual(w.ran, ["send_email"]);
  assert.match(s.notice(1), /limit/);
  assert.match(s.notice(1), /Done: send_email answered/);
  assert.equal(s.engine.turns("T").at(-1)?.state, "completed");
});

test("the same after a restart, also for an engine that runs its own tools", async () => {
  const w = world((n, now) =>
    n === 1 ? [{ type: "block", kind: "tool_call", payload: { id: "own1", name: "Edit" } }, full(now + HOUR)] : ok,
  );
  const a = w.start("host:a");
  say(a.engine);
  await a.engine.idle("T");
  w.clock.advance(HOUR);
  const b = w.start("host:b");
  await b.later(0);
  assert.equal(w.tries(), 2, "carried on, not given up");
  assert.match(b.notice(0), /Edit/);
  assert.equal(b.engine.turns("T").at(-1)?.state, "completed");
});

test("a second refusal keeps what the first try did, and the chat hears of the wait once", async () => {
  const w = world((n, now) => (n === 1 ? mid(now) : n < 4 ? [full(now + HOUR)] : ok));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  for (let i = 0; i < 3; i++) await s.later(HOUR);
  assert.equal(w.tries(), 4);
  assert.deepEqual(w.ran, ["send_email"]);
  assert.match(s.notice(3), /Done: send_email answered/, "the last try still knows what the first one did");
  assert.equal(w.failed(s.engine).filter((f) => f.waits !== undefined && !(f as { quiet?: boolean }).quiet).length, 1);
  assert.equal(s.engine.turns("T").at(-1)?.state, "completed");
});

test("a weekly limit: what was done is still known seven days later", async () => {
  const w = world((n, now) => (n === 1 ? [mid(now)[0]!, full(now + 7 * DAY)] : ok));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  await s.later(7 * DAY);
  assert.match(s.notice(1), /Done: send_email answered/);
});

test("no time from the provider: the wait grows from fifteen minutes to an hour, and never ends by itself", async () => {
  const w = world((n) => (n < 6 ? [full()] : ok));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  const waits: number[] = [];
  for (let i = 0; i < 5; i++) {
    const ms = w.queue.list("T")[0]!.heldUntil! - w.clock.now();
    waits.push(ms / MIN);
    await s.later(ms);
  }
  assert.equal(waits[0], 15);
  assert.equal(waits.at(-1), 60);
  assert.ok(
    waits.every((m) => m >= 15 && m <= 60),
    waits.join(),
  );
  assert.equal(w.queue.list("T")[0]!.state, "done");
});

test("the same person writes again, or an account is added: work that waits is tried at once", async () => {
  for (const how of ["writes", "account"] as const) {
    const w = world((n, now) => (n === 1 ? [full(now + 5 * HOUR)] : ok));
    const s = w.start("host:a");
    say(s.engine);
    await s.engine.idle("T");
    if (how === "writes") say(s.engine, "Try it now");
    else assert.equal(s.engine.releaseHeld("T"), 1);
    await s.engine.idle("T");
    assert.ok(w.tries() >= 2, how);
    assert.ok(
      w.queue.list("T").every((r) => r.state === "done" || r.state === "consumed"),
      how,
    );
  }
});

test("another agent in the same chat goes on while one waits", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + HOUR)] : ok));
  const s = w.start("host:a");
  s.engine.engage("T", { id: "books", mode: "listen" });
  say(s.engine);
  await s.engine.idle("T");
  s.engine.wake("T", "books", { about: "test", from: "dana" });
  await s.engine.idle("T");
  assert.equal(w.queue.list("T").find((r) => r.agentId === "books")!.state, "done");
  assert.equal(w.queue.list("T").find((r) => r.agentId === "intake")!.state, "queued");
});

const MAILED = "Done: send_email answered";
test("a server that stops in the second try, and a plan that is full again: the next try still knows what is done", async () => {
  const w = world((n, now) => (n === 1 ? mid(now) : n === 3 ? [full(now + HOUR)] : ok));
  w.hung.add(2);
  const a = w.start("host:a");
  say(a.engine);
  await a.engine.idle("T");
  a.look(HOUR);
  await a.dies(2);
  w.clock.advance(HOUR);
  const b = w.start("host:b");
  await b.later(0);
  assert.equal(w.tries(), 3);
  assert.match(b.notice(0), new RegExp(MAILED), "the try after the stop");
  await b.later(HOUR);
  assert.match(b.notice(1), new RegExp(MAILED), "and the one after the full plan");
  assert.doesNotMatch(b.notice(1), /list of what you did is not there/);
  assert.equal(b.engine.turns("T").at(-1)?.state, "completed");
  assert.deepEqual(w.ran, ["send_email"]);
});

test("two servers stop one after the other in the middle of a try: the work goes on and is not called lost", async () => {
  const w = world((n, now) => (n === 1 ? mid(now) : ok));
  w.hung.add(2).add(3);
  const a = w.start("host:a");
  say(a.engine);
  await a.engine.idle("T");
  a.look(HOUR);
  await a.dies(2);
  w.clock.advance(HOUR);
  const b = w.start("host:b");
  b.look(0);
  await b.dies(3);
  w.clock.advance(HOUR);
  const c = w.start("host:c");
  await c.later(0);
  assert.equal(w.tries(), 4);
  assert.match(c.notice(0), new RegExp(MAILED));
  assert.equal(c.engine.turns("T").at(-1)?.state, "completed");
  assert.deepEqual(w.ran, ["send_email"]);
});

test("a step of a later try with the same id as an earlier one does not take its place on the list", async () => {
  const again: DriverEvent = { type: "tool_call", id: "c1", name: "read_prices", input: {} };
  const w = world((n, now) => (n === 1 ? mid(now) : n === 2 ? [again, full(now + HOUR)] : ok));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  await s.later(HOUR);
  await s.later(HOUR);
  assert.match(s.notice(2), new RegExp(MAILED));
  assert.match(s.notice(2), /Done: read_prices answered/);
});

const stopped = (e: ReturnType<ReturnType<typeof world>["start"]>["engine"]) =>
  e
    .events("T")
    .filter((x) => x.type === "turn.failed" || x.type === "turn.cancelled")
    .map((x) => x.type);
test("Stop while a refused try is being closed: the chat hears that it stopped, and not that it waits", async () => {
  for (const where of ["cost", "hook"] as const) {
    let pressed = 0;
    const recorded: string[] = [];
    const press = async (e: ReturnType<typeof createTurnEngine>): Promise<void> => {
      if (pressed++ === 0) await e.stop("T", { by: { id: "dana", kind: "person" } });
    };
    const w = world((n, now) => (n === 1 ? [full(now + HOUR)] : ok), where === "cost" ? press : undefined);
    const s = w.start(
      "host:a",
      "chat",
      where === "hook"
        ? {
            onTurnEnd: async (turn) => void recorded.push(turn.state),
            hooks: {
              asks: () => true,
              fire: async (h: { event: string }) => (
                h.event === "turn.end" && (await press(s.engine)),
                { block: null, notes: [], ran: 0 }
              ),
            } as never,
          }
        : {},
    );
    say(s.engine);
    await s.engine.idle("T");
    assert.equal(pressed > 0, true, where);
    if (where === "hook") assert.deepEqual(recorded, ["cancelled"], "the record of the turn says stopped, not failed");
    assert.deepEqual(stopped(s.engine), ["turn.cancelled"], where);
    assert.equal(s.engine.turns("T").at(-1)?.state, "cancelled", where);
    await s.later(2 * HOUR);
    assert.equal(w.tries(), 1, where);
  }
});

test("a server that stops right after a step of the first try, then a full plan: the step stays on the list", async () => {
  const w = world((n, now) => (n === 1 ? mid(now) : n === 2 ? [full(now + HOUR)] : ok));
  w.mailThenDie();
  const a = w.start("host:a");
  say(a.engine);
  await a.dies(1);
  w.clock.advance(HOUR);
  const b = w.start("host:b");
  await b.later(0);
  await b.later(HOUR);
  assert.equal(w.tries(), 3);
  assert.match(b.notice(1), new RegExp(MAILED));
  assert.deepEqual(w.ran, ["send_email"]);
});

const spent: DriverEvent = { type: "error", code: "engine.goal_budget", message: "the budget is used up" };
const quiet = (e: { events: (t: string) => unknown[] }): boolean[] =>
  (e.events("T") as Array<{ type: string; quiet?: boolean }>).filter((x) => x.type === "turn.failed").map((x) => x.quiet === true);

test("an answer a goal's budget stopped waits, looks again after a minute, then less and less often, and is told once", async () => {
  const w = world(() => [spent]);
  const s = w.start("host:a");
  say(s.engine);
  const gaps: number[] = [];
  await s.engine.idle("T");
  for (let i = 0; i < 16; i++) {
    const row = w.queue.list("T")[0]!;
    assert.equal(row.state, "queued");
    const gap = row.heldUntil! - w.clock.now();
    gaps.push(gap);
    await s.later(gap);
  }
  assert.equal(gaps[0], MIN);
  assert.ok(gaps.every((g, i) => g >= MIN && g <= DAY && (i === 0 || g >= gaps[i - 1]!)), gaps.join(" "));
  assert.equal(gaps.at(-1), DAY);
  assert.deepEqual(quiet(s.engine), [false, ...gaps.map(() => true)]);
});

test("the same answer goes on by itself once the budget has room, also after a restart", async () => {
  const w = world((n) => (n === 1 ? [spent] : ok));
  const a = w.start("host:a");
  say(a.engine);
  await a.engine.idle("T");
  const b = w.start("host:b");
  await b.later(MIN);
  assert.equal(b.engine.turns("T").at(-1)?.state, "completed");
  assert.equal(w.queue.list("T").length, 1);
  assert.equal(w.queue.list("T")[0]!.state, "done");
});

test("a wait whose reason changes is told again, and a full plan's long wait does not make the budget's first look late", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + 5 * HOUR)] : n === 2 ? [spent] : [full(now + HOUR)]));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  await s.later(5 * HOUR);
  assert.equal(w.queue.list("T")[0]!.heldUntil! - w.clock.now(), MIN);
  await s.later(MIN);
  assert.deepEqual(quiet(s.engine), [false, false, false]);
});

test("the Space's own limit still ends the turn, as before", async () => {
  const w = world(() => [{ type: "error", code: "engine.budget", message: "the Space's limit" }]);
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  assert.equal(w.queue.list("T")[0]!.state, "done");
});

const busy: DriverEvent = { type: "error", code: "engine.goal_budget_busy", message: "other work holds the budget" };

test("an answer that waits for its turn at a goal's budget looks again within seconds, never later than a minute, and the chat is not told", async () => {
  const w = world((n) => (n <= 8 ? [busy] : ok));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  const gaps: number[] = [];
  for (let i = 0; i < 8; i++) {
    const row = w.queue.list("T")[0]!;
    assert.equal(row.state, "queued");
    const gap = row.heldUntil! - w.clock.now();
    gaps.push(gap);
    await s.later(gap);
  }
  assert.equal(gaps[0], 15_000);
  assert.ok(gaps.every((g) => g >= 15_000 && g <= MIN), gaps.join(" "));
  assert.deepEqual(quiet(s.engine), gaps.map(() => true));
  assert.equal(s.engine.turns("T").at(-1)?.state, "completed");
});

test("a budget that is really used up is told once, also when the answer waited for its turn before or in between", async () => {
  const w = world((n) => (n === 1 || n === 3 ? [busy] : [spent]));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  for (let i = 0; i < 3; i++) await s.later(w.queue.list("T")[0]!.heldUntil! - w.clock.now());
  assert.deepEqual(quiet(s.engine), [true, false, true, true]);
});

test("a full plan that was told, then a turn at the budget, then a used-up budget: the new reason is told", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + HOUR)] : n === 2 ? [busy] : [spent]));
  const s = w.start("host:a");
  say(s.engine);
  await s.engine.idle("T");
  for (let i = 0; i < 2; i++) await s.later(w.queue.list("T")[0]!.heldUntil! - w.clock.now());
  assert.deepEqual(quiet(s.engine), [false, true, false]);
});

const paidAsks = (): Error => Object.assign(new Error("A paid key could answer."), { code: "paid_fallback" });
const plan = { ref: "#plan", driver: "api", kind: "subscription" } as never;

test("a message waits, and is not lost, while only a paid key nobody has approved could answer it", async () => {
  let full = true;
  const w = world(() => ok);
  const s = w.start("host:a", "chat", {
    resolveAccount: async () => {
      if (full) throw paidAsks();
      return plan;
    },
  });
  say(s.engine);
  await s.engine.idle("T");
  assert.equal(w.queue.list("T")[0]!.state, "queued", "the message is still waiting");
  assert.equal(w.failed(s.engine)[0]!.code, "paid_fallback");
  assert.ok(w.failed(s.engine)[0]!.waits !== undefined, "the chat is told it waits");
  assert.equal(w.tries(), 0, "nothing ran, so the paid key was not used");
  full = false;
  await s.later(2 * HOUR);
  assert.equal(w.tries(), 1, "the plan has room again and the message is answered, with nobody writing again");
  assert.equal(w.queue.list("T")[0]!.state, "done");
});

test("when the plan refuses and the next account needs a yes, the work waits for the time the plan opens", async () => {
  const w = world((n, now) => (n === 1 ? [full(now + 2 * HOUR)] : ok));
  const free = w.clock.now() + 2 * HOUR;
  const s = w.start("host:a", "chat", {
    resolveAccount: async () => plan,
    nextAccount: async () => {
      throw paidAsks();
    },
  });
  say(s.engine);
  await s.engine.idle("T");
  assert.equal(w.failed(s.engine)[0]!.code, "paid_fallback");
  assert.equal(w.failed(s.engine)[0]!.waits, free);
  assert.equal(w.queue.list("T")[0]!.heldUntil, free);
  await s.later(2 * HOUR + MIN);
  assert.equal(w.queue.list("T")[0]!.state, "done");
});

const account = (ref: string) => ({ ref, driver: "claude_code", model: "m" }) as never;
/** Two AI accounts of which the first gets full. As the server does it, the next try asks again which one is free. */
function twoAccounts() {
  const full = new Set<string>();
  const used: string[] = [];
  return {
    used,
    more: {
      resolveAccount: async () => {
        const ref = full.has("acc_1") ? "acc_2" : "acc_1";
        used.push(ref);
        return account(ref);
      },
      nextAccount: async (q: { unavailable?: readonly string[] }) => {
        for (const r of q.unavailable ?? []) full.add(r);
        return full.has("acc_2") ? null : account("acc_2");
      },
    } as never,
  };
}

test("an account that gets full in the middle of the work: it goes on at once on the next account, told what is done", async () => {
  const w = world((n, now) => (n === 1 ? [{ type: "text", text: "I start with the letter." }, ...mid(now)] : ok));
  const two = twoAccounts();
  const s = w.start("host:a", "chat", two.more);
  say(s.engine);
  await s.engine.idle("T");
  assert.equal(w.tries(), 2, "no clock had to move");
  assert.deepEqual(two.used, ["acc_1", "acc_2"]);
  assert.deepEqual(w.ran, ["send_email"], "sent once");
  assert.match(s.notice(1), /Done: send_email answered/);
  assert.equal(s.engine.turns("T").at(-1)?.state, "completed");
  assert.ok(w.failed(s.engine).every((f) => (f as { quiet?: boolean }).quiet === true), "nobody is told that it waits");
});

test("with every account full in the middle of the work it waits for the time the last one gave, as before", async () => {
  const w = world((n, now) => (n < 3 ? mid(now) : ok));
  const two = twoAccounts();
  const s = w.start("host:a", "chat", two.more);
  say(s.engine);
  await s.engine.idle("T");
  assert.equal(w.tries(), 2);
  assert.equal(w.queue.list("T")[0]!.state, "queued");
  assert.ok(w.queue.list("T")[0]!.heldUntil! > w.clock.now());
});

test("the same full account given again is not tried again at once", async () => {
  const w = world((_n, now) => mid(now));
  const s = w.start("host:a", "chat", {
    resolveAccount: async () => account("acc_1"),
    nextAccount: async () => account("acc_2"),
  } as never);
  say(s.engine);
  await s.engine.idle("T");
  assert.equal(w.tries(), 2);
  assert.ok(w.queue.list("T")[0]!.heldUntil! > w.clock.now());
});
