// The other half of hooks.turns: a consumer that waits for a named one (`after`), and what is saved while the log is asked.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TRIES } from "../src/daemon/consumers.ts";
import { ev, type Ev, type Run, busy, runner, zeros } from "./hooks.turns.kit.ts";

// The consumer that wakes agents names the one that takes the agents of a person who left out of the chat (`after`): it never handles an event the named one has not come past.
const WAITS = { message: ["m.left"] };
/** How often the scheduler asks by itself. */
const REST = 5_000;

test("a leave and then a message, both saved while a job between the two is at work: the agents are out before anybody is woken", async () => {
  const seen: string[] = [];
  const events = [ev(1, "middle")];
  const r = runner(
    zeros("left", "middle", "message"),
    events,
    {
      left: () => void seen.push("agents out"),
      middle: () => void events.push(ev(2, "left"), ev(3, "message")), // no pump: the round itself has to go on
      message: () => void seen.push("agent woken"),
    },
    WAITS,
  );
  await r.pump();
  assert.deepEqual(seen, ["agents out", "agent woken"]);
});

test("the job that takes the agents out fails once: the message waits for it, one try is used in one round, and nothing is lost or handled twice", async () => {
  const seen: string[] = [];
  let failed = 0,
    down = true,
    t = 0;
  const db = zeros("left", "message");
  const events = [ev(1, "message"), ev(2, "left"), ev(3, "message"), ev(4, "message")];
  const r = runner(
    db,
    events,
    {
      left: (e) => {
        if (down) {
          failed++;
          throw new Error("busy for a moment");
        }
        seen.push(`out ${e.seq}`);
      },
      message: (e) => void seen.push(`woken ${e.seq}`),
    },
    WAITS,
    () => t,
  );
  await r.pump();
  assert.deepEqual(seen, ["woken 1"], "what was written before the leave is not held up");
  assert.equal(failed, 1);
  assert.ok(db.get("m.message")! < 3, "the message that waits is not stored as read");
  down = false;
  t += REST;
  await r.pump();
  await r.pump();
  assert.deepEqual(seen, ["woken 1", "out 2", "woken 3", "woken 4"]);
});

test("the server stops while a message waits: the next start takes the agents out first and then hands the message over", async () => {
  const seen: string[] = [];
  const db = zeros("left", "message");
  const events = [ev(1, "left"), ev(2, "message")];
  const message = (): void => void seen.push("agent woken");
  const first = runner(db, events, { left: () => Promise.reject(new Error("busy for a moment")), message }, WAITS);
  await first.pump();
  await first.close(100);
  assert.equal(seen.length, 0);
  const second = runner(db, events, { left: () => void seen.push("agents out"), message }, WAITS);
  await second.start();
  await second.pump();
  assert.deepEqual(seen, ["agents out", "agent woken"]);
});

test("the job that takes the agents out never works: after its tries it skips that event, and waking goes on", async () => {
  let failed = 0,
    woken = 0,
    t = 0;
  const r = runner(
    zeros("left", "message"),
    [ev(1, "left"), ev(2, "message")],
    {
      left: () => {
        failed++;
        throw new Error("broken");
      },
      message: () => void woken++,
    },
    WAITS,
    () => t,
  );
  for (let i = 1; i < MAX_TRIES; i++, t += REST) await r.pump();
  assert.deepEqual([failed, woken], [MAX_TRIES - 1, 0]);
  await r.pump();
  assert.deepEqual([failed, woken], [MAX_TRIES, 1]);
});

test("a busy company does not use up the tries: however much is saved, a job others wait for is tried again only after a rest", async () => {
  let failed = 0,
    woken = 0,
    t = 0;
  const events = [ev(1, "left"), ev(2, "message")];
  const r = runner(
    zeros("left", "message"),
    events,
    {
      left: () => {
        failed++;
        throw new Error("busy for a moment");
      },
      message: () => void woken++,
    },
    WAITS,
    () => t,
  );
  const people = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      events.push(ev(events.length + 1, "message"));
      await Promise.all([r.pump(), r.pump()]); // the second one comes while the first is at work, so there is another round at once
    }
  };
  await people();
  assert.deepEqual([failed, woken], [1, 0]);
  t += REST;
  await people();
  assert.deepEqual([failed, woken], [2, 0], "after the rest it is tried once more, not twenty times");
});

test("while a failed job rests, the server does not look again and again for the ones that wait for it", async () => {
  let t = 0,
    looks = 0;
  const events = [ev(1, "left"), ev(2, "message")];
  const r = runner(
    zeros("left", "message"),
    Object.assign(events, {
      at: (i: number) => {
        looks++;
        t++; // a millisecond for each look, so that looking in circles ends when the rest does
        return events[events.length + i];
      },
    }),
    {
      left: () => {
        throw new Error("busy for a moment");
      },
      message: () => undefined,
    },
    WAITS,
    () => t,
  );
  await r.pump();
  await r.pump();
  assert.ok(looks <= 8, `${looks} looks at the log in two rounds`);
});

test("a job nobody waits for is tried again at the next round, as before", async () => {
  let failed = 0;
  const r = runner(zeros("alone"), [ev(1, "alone")], { alone: () => { failed++; throw new Error("busy for a moment"); } }, {}, () => 0);
  await r.pump();
  await r.pump();
  assert.equal(failed, 2);
});

test("a named job that is not there holds nobody up", async () => {
  let woken = 0;
  const r = runner(zeros("message"), [ev(1, "message")], { message: () => void woken++ }, WAITS);
  await r.pump();
  assert.equal(woken, 1);
});

const CROWD = Array.from({ length: 100 }, (_, i) => `idle${i}`);

test("a hundred consumers with nothing to do do not each ask the log, so a message is not held up by them", async () => {
  let asked = 0,
    told = 0;
  const events: Ev[] = [];
  const db = zeros(...CROWD, "message");
  const r = runner(db, events, { ...Object.fromEntries(CROWD.map((t) => [t, () => undefined])), message: () => void told++ }, {}, undefined, () => void asked++);
  await r.pump(); // everybody is at the end of the log
  for (let n = 1; n <= 3; n++) {
    asked = 0;
    events.push(ev(events.length + 1, "message"));
    await r.pump();
    assert.equal(told, n);
    assert.ok(asked <= 10, `the log was asked ${asked} times for one message`);
  }
  await r.close();
  assert.deepEqual([...new Set(db.values())], [3], "everybody is stored at the head");
});

test("what is saved while the log is being asked is not missed, by whoever it is for", async () => {
  const took: string[] = [];
  const events: Ev[] = [];
  const types = [...CROWD.slice(0, 5), "message"];
  let left = 40;
  const holder: { r?: ReturnType<typeof runner> } = {};
  const save = (type: string): void => {
    events.push(ev(events.length + 1, type));
    void holder.r!.pump(); // what a commit does
  };
  const r = (holder.r = runner(zeros(...types), events, Object.fromEntries(types.map((t) => [t, (e: { seq: number }) => void took.push(`${t} ${e.seq}`)])), {}, undefined, async () => {
    if (left > 0) save(types[--left % types.length]!); // saved between the question and its answer
    await Promise.resolve();
    if (left > 0) save(types[(left -= 1) % types.length]!);
  }));
  await r.pump();
  await r.pump();
  assert.equal(events.length, 40);
  assert.deepEqual(took.toSorted(), events.map((e) => `${e.type} ${e.seq}`).toSorted(), "each event once, to the one it is for");
});

test("more is saved at once than is remembered: a consumer far behind still gets all of it", async () => {
  const got: number[] = [];
  const events: Ev[] = [];
  const r = runner(zeros("idle0", "message"), events, { idle0: () => undefined, message: (e) => void got.push(e.seq) });
  await r.pump();
  for (let i = 1; i <= 6_000; i++) events.push(ev(i, i % 1_000 === 1 ? "message" : "other"));
  await r.pump();
  assert.deepEqual(got, [1, 1_001, 2_001, 3_001, 4_001, 5_001]);
});

test("what another process saved, without a word to this one, is found at the next pump", async () => {
  const got: number[] = [];
  const events: Ev[] = [ev(1, "other")];
  const r = runner(zeros("message"), events, { message: (e) => void got.push(e.seq) });
  await r.pump();
  events.push(ev(2, "message"));
  await r.pump();
  assert.deepEqual(got, [2]);
});

test("jobs that save something while they work do not make everybody after them ask the log again", async () => {
  let asked = 0;
  const events: Ev[] = [];
  const working = CROWD.filter((_, i) => i % 5 === 0);
  const holder: { r?: ReturnType<typeof runner> } = {};
  const save = (type: string): void => {
    events.push(ev(events.length + 1, type));
    void holder.r?.pump(); // what a commit does
  };
  const r = (holder.r = runner(zeros(...CROWD), events, Object.fromEntries(CROWD.map((t) => [t, () => save("other")])), {}, undefined, () => void asked++));
  await r.pump();
  asked = 0;
  for (const t of working) events.push(ev(events.length + 1, t));
  await r.pump();
  assert.equal(events.length, 40, "each of the twenty was told, once");
  assert.ok(asked <= 30, `the log was asked ${asked} times for twenty events`);
});

test("more is saved at once than one answer of the log holds: the one whose event comes last still gets it", async () => {
  const got: string[] = [];
  const events: Ev[] = [ev(1, "message")];
  const r = runner(zeros("message", "idle0"), events, { message: (e) => void got.push(`message ${e.seq}`), idle0: (e) => void got.push(`idle0 ${e.seq}`) });
  await r.pump();
  for (let i = 2; i <= 300; i++) events.push(ev(i, "message"));
  events.push(ev(301, "idle0"));
  await r.pump();
  assert.equal(got.length, 301);
  assert.equal(got.at(-1), "idle0 301");
});

test("a job that waits while thousands are saved in small lots still gets its own old event", async () => {
  let clock = 0,
    lots = 15;
  const got: number[] = [];
  const events: Ev[] = [];
  const holder: { r?: ReturnType<typeof runner> } = {};
  const work = (): void => {
    if (lots-- <= 0) return;
    for (let i = 0; i < 150; i++) events.push(ev(events.length + 1, "work"));
    clock += 60; // its turn is over, and it is asked again before the one after it
    void holder.r!.pump();
  };
  const r = (holder.r = runner(zeros("work", "late"), events, { work, late: (e) => void got.push(e.seq) }, {}, () => clock));
  await r.pump();
  events.push(ev(1, "late"), ev(2, "work"));
  await r.pump();
  assert.equal(events.length, 2 + 15 * 150);
  assert.deepEqual(got, [1]);
});

test("one slow job in a short round does not put off the ones after it: they have their turn before the round starts over", async () => {
  // a person answered a card: waking the agent took a moment, the agent went on and saved more, and the job that takes the answered card away was put off each time
  let clock = 0;
  const seen: string[] = [];
  const events: Ev[] = [];
  const holder: { r?: ReturnType<typeof runner> } = {};
  const r = (holder.r = runner(
    zeros("first", "wake", "close"),
    events,
    {
      first: () => void seen.push("first"),
      wake: () => {
        seen.push("wake");
        clock += 60; // longer than one turn
        events.push(ev(events.length + 1, "first"));
        void holder.r!.pump();
      },
      close: () => void seen.push("close"),
    },
    {},
    () => clock,
  ));
  await r.pump();
  events.push(ev(1, "wake"), ev(2, "close"));
  await r.pump();
  assert.deepEqual(seen, ["wake", "close", "first"]);
});

/** While `slow` works, something for `opened` and then something for `closed` is saved: closed clears what opened files. */
async function openedAndClosedMeanwhile(order: string[]): Promise<string[]> {
  const seen: string[] = [];
  const events: Ev[] = [];
  const holder: { r?: ReturnType<typeof runner> } = {};
  const work: Record<string, Run> = {
    slow: () => {
      events.push(ev(3, "opened"), ev(4, "closed"));
      void holder.r!.pump();
    },
    opened: (e) => void seen.push(`filed ${e.seq}`),
    closed: (e) => void seen.push(`cleared ${e.seq}`),
  };
  const r = (holder.r = runner(zeros(...order), events, Object.fromEntries(order.map((name) => [name, work[name]!]))));
  await r.pump();
  events.push(ev(1, "slow"), ev(2, "closed"));
  await r.pump();
  return seen;
}

test("a notice opened and closed before the filing job had its turn is filed first and then cleared", async () => {
  assert.deepEqual(await openedAndClosedMeanwhile(["slow", "opened", "closed"]), ["cleared 2", "filed 3", "cleared 4"]);
});

test("a notice opened and closed after the filing job had its turn is filed first and then cleared", async () => {
  assert.deepEqual(await openedAndClosedMeanwhile(["opened", "slow", "closed"]), ["cleared 2", "filed 3", "cleared 4"]);
});

test("what the job that takes the agents out saves reaches the engine before the message that waited for it", async () => {
  // the job notes that the agent only listens now, and the engine's own list of who answers is kept by a job between the two
  const seen: string[] = [];
  let t = 0,
    down = true;
  const events: Ev[] = [];
  const holder: { r?: ReturnType<typeof runner> } = {};
  const r = (holder.r = runner(
    zeros("first", "left", "roster", "message"),
    events,
    {
      first: (e) => void seen.push(`first ${e.seq}`),
      left: () => {
        if (down) throw new Error("busy for a moment");
        seen.push("agents out");
        events.push(ev(3, "roster"), ev(4, "first"));
        void holder.r!.pump(); // what a commit does
      },
      roster: () => void seen.push("engine told"),
      message: () => void seen.push("message handed over"),
    },
    WAITS,
    () => t,
  ));
  await r.pump();
  events.push(ev(1, "left"), ev(2, "message"));
  await r.pump();
  assert.deepEqual(seen, [], "the message waits");
  down = false;
  t += REST;
  await r.pump();
  assert.deepEqual(seen, ["agents out", "first 4", "engine told", "message handed over"]);
});
