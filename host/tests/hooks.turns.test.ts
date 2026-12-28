// A consumer with a very long pile lets the ones before it take what is saved meanwhile (host/src/daemon/consumers.ts), and nobody overtakes an earlier one. On a large company search had 200,000 events to
// read, and an agent a person wrote to stayed silent for minutes: the consumer that starts it was only asked again after search had read all of it.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TRIES } from "../src/daemon/consumers.ts";
import { realClock } from "../../kernel/src/clock/index.ts";
import { ev, type Run, busy, runner, PILE, pile, zeros, inOrder } from "./hooks.turns.kit.ts";

test("a later consumer never overtakes an earlier one that is still reading, also when something is saved all the time", async () => {
  const long: number[] = [];
  let readWhenTold = -1;
  const db = zeros("long", "message");
  const r = runner(db, [...pile(), ev(PILE + 1, "message")], {
    long: (e) => {
      long.push(e.seq);
      busy(1);
      void r.pump();
    },
    message: () => void (readWhenTold = long.length),
  });
  await r.pump();
  assert.equal(readWhenTold, PILE);
  assert.deepEqual(long, inOrder, "the pile is read once, in order");
  assert.deepEqual(Object.fromEntries(db), { "m.long": PILE + 1, "m.message": PILE + 1 }, "both are stored at the head");
});

test("a message written while the pile is being read is taken at the next stop of the pile, by an earlier consumer that had nothing left to read", async () => {
  const long: number[] = [];
  const events = pile();
  let writtenAt = -1,
    toldAt = -1;
  const r = runner(zeros("message", "long"), events, {
    message: () => void (toldAt = long.length),
    long: (e) => {
      long.push(e.seq);
      busy(1);
      if (long.length === 200) {
        events.push(ev(PILE + 1, "message"));
        writtenAt = long.length;
        void r.pump(); // what the commit of the message does
      }
    },
  });
  await r.pump();
  assert.ok(toldAt >= writtenAt && toldAt < writtenAt + PILE / 4, `written at ${writtenAt}, taken at ${toldAt} of ${PILE}`);
  assert.deepEqual(long, inOrder);
});

test("a consumer that fails for a moment during a long pile does not use up its tries: its event is not skipped", async () => {
  let failed = 0,
    taken = 0,
    down = true;
  const events = [...pile(), ev(PILE + 1, "message")];
  const r = runner(zeros("message", "long"), events, {
    message: () => {
      if (down) {
        failed++;
        throw new Error("away for a moment");
      }
      taken++;
    },
    long: () => {
      busy(1);
      void r.pump(); // the server is busy: something is saved all the time, so every stop asks the earlier ones
    },
  });
  await r.pump();
  assert.ok(failed >= 1 && failed < MAX_TRIES, `${failed} tries were used while the pile was read`);
  down = false;
  await r.pump();
  assert.equal(taken, 1, "the event is handed over once the consumer works again");
});

/** `leave` fails once, then a message is written during the pile. `skipAt`: five seconds go by after this many events of the pile. */
async function failsOnce(skipAt: number) {
  const seen: string[] = [];
  let read = 0,
    toldAt = -1,
    skipped = 0;
  const events = [...pile(), ev(PILE + 1, "leave")];
  const r = runner(zeros("leave", "message", "long"), events, {
    leave: () => {
      seen.push("leave");
      if (seen.length === 1) throw new Error("away for a moment");
    },
    message: () => {
      seen.push("message");
      toldAt = read;
    },
    long: () => {
      read++;
      busy(1);
      if (read === 200) events.push(ev(PILE + 2, "message"));
      if (read === skipAt) skipped = 5_000;
      if (read >= 200) void r.pump();
    },
  });
  const real = realClock.monotonic!;
  realClock.monotonic = () => performance.now() + skipped;
  try {
    await r.pump();
  } finally {
    realClock.monotonic = real;
  }
  return { seen, toldAt };
}

test("a message written during a long pile never goes ahead of an earlier consumer that failed once and waits for its next try", async () => {
  assert.deepEqual((await failsOnce(-1)).seen, ["leave", "leave", "message"]);
});

test("once the wait of the failed consumer is over it is tried first, and then the message is taken, still during the pile", async () => {
  const { seen, toldAt } = await failsOnce(400);
  assert.deepEqual(seen, ["leave", "leave", "message"]);
  assert.ok(toldAt >= 400 && toldAt < 400 + PILE / 4, `the wait was over at 400, the message was taken at ${toldAt} of ${PILE}`);
});

test("a stop in the middle of the pile ends the pass at once, and the next start goes on where it was: nothing lost, nothing twice", async () => {
  const got = { long: [] as number[], message: [] as number[] };
  const db = zeros("long", "message");
  const events = [...pile(), ev(PILE + 1, "message")];
  const consumers = (): Record<string, Run> => ({
    long: (e) => {
      got.long.push(e.seq);
      busy(1);
    },
    message: (e) => void got.message.push(e.seq),
  });
  const first = runner(db, events, consumers());
  const pass = first.pump();
  while (got.long.length < 120) await new Promise((done) => setImmediate(done));
  await first.close();
  await pass;
  assert.ok(got.long.length < PILE / 2, `the stop came after ${got.long.length} events`);
  assert.equal(db.get("m.long"), got.long.at(-1), "the stored place is the last event handed over");
  await runner(db, events, consumers()).pump();
  assert.deepEqual(got.long, inOrder);
  assert.deepEqual(got.message, [PILE + 1]);
});
