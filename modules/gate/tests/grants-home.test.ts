// A job typed on Home moves to its own thread (gate.grants.ask movedFrom, callsOff): one order stays one permission, and what the person says on Home later still reaches it.
import test from "node:test";
import assert from "node:assert/strict";
import { inChatHarness as harness, codeOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob } from "../fixtures/seed.ts";
import { askedIn, callsOff, stoppedIn } from "../../../lib/asked.ts";
import { changedIn, endsIn, namedIn, smallTalk } from "../../../lib/named.ts";

const HOME = "thr_home";
const JOB = "thr_job";
const LEE = "lee@acme.test";
const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
const says = (h: Harness, messageId: string, body: string, more: Record<string, unknown> = {}, threadId = HOME) =>
  h.call(
    "gate.grants.ask",
    // a value of undefined takes a field out
    JSON.parse(JSON.stringify({ threadId, messageId, asked: askedIn(body), stopped: stoppedIn(body), named: namedIn(body), changes: changedIn(body), ends: endsIn(body), ...(smallTalk(body) ? {} : { callsOff: "here" }), ...more })),
    alice as never,
  );
const move = (h: Harness, messageId: string, job = JOB, who: unknown = alice) =>
  h.call("gate.grants.ask", { threadId: job, messageId, asked: [], movedFrom: HOME }, who as never);
const sends = async (h: Harness, to = LEE, threads = [JOB, HOME]): Promise<boolean> =>
  ((await h.call("gate.grants.take", { act: "send", targets: [to], turn: { person: alice.id, threads } }, gate)) as { granted: boolean }).granted;

async function moved(): Promise<Harness> {
  const h = harness();
  await says(h, "msg_1", `Email ${LEE} the offer`);
  await move(h, "msg_1");
  return h;
}

test("one order typed on Home is one permission: it goes along to the job and is spent there once", async () => {
  const h = await moved();
  assert.equal(await sends(h, LEE, [HOME]), false, "nothing is left on Home for other work");
  assert.equal(await sends(h), true);
  assert.equal(await sends(h), false, "the second one asks");
  await move(h, "msg_1");
  assert.equal(await sends(h), false, "moved again, after a restart, it is still spent");
});

test("an order spent on Home before the job left is spent in the job too", async () => {
  const h = harness();
  await says(h, "msg_1", `Email ${LEE} the offer`);
  assert.equal(await sends(h, LEE, [HOME]), true);
  await move(h, "msg_1");
  assert.equal(await sends(h), false);
});

test("changing or deleting the words on Home takes the order back in the job", async () => {
  const h = await moved();
  await h.call("gate.grants.ask", { threadId: HOME, messageId: "msg_1", asked: [], takeBack: true }, alice as never);
  assert.equal(await sends(h), false);
});

// "Write more politely" to "Make sure ...": typed by guard on a real server, 27 Dec. Each looks like a new job and changes the waiting one
const CHANGES = [
  "Please don't send anything for now", "Stop, do not message anybody", "Wait", "Nein, nicht senden", "Scratch that, I will tell Lee myself", "Wrong person, I meant Nora", "Show me the text first", "Jangan kirim",
  "Write more politely", "Make everything shorter", "Translate into German please", "Read me what you wrote", "Tell Nora the lamp is on", "Make sure the light is really on", "Look up what the lamp costs", "Email sam@acme.test the plan",
];
test("whatever is typed on Home next makes a job that has not sent yet ask, whether it left Home or not", async () => {
  for (const next of CHANGES) {
    const left = await moved();
    await says(left, "msg_2", next);
    assert.equal(await sends(left), false, `${next}: the job had left`);
    const waits = harness();
    await says(waits, "msg_1", `Email ${LEE} the offer`);
    await says(waits, "msg_2", next, { waiting: ["msg_1"] });
    await move(waits, "msg_1");
    assert.equal(await sends(waits), false, `${next}: it still waited on Home`);
  }
});

test("a new order that makes the one before it ask can itself be sent", async () => {
  const h = await moved();
  await says(h, "msg_2", "Email sam@acme.test the plan");
  await move(h, "msg_2", "thr_job2");
  assert.equal(await sends(h, "sam@acme.test", ["thr_job2", HOME]), true);
});

test("thanks, a yes or a greeting on Home leaves the order of a job alone, whether it left Home or not", async () => {
  for (const next of ["Thanks!", "yes please", "Good morning", "Hi there"]) {
    const left = await moved();
    await says(left, "msg_2", next);
    assert.equal(await sends(left), true, `${next}: the job had left`);
    const waits = harness();
    await says(waits, "msg_1", `Email ${LEE} the offer`);
    await says(waits, "msg_2", next, { waiting: ["msg_1"] });
    await move(waits, "msg_1");
    assert.equal(await sends(waits), true, `${next}: it still waited on Home`);
  }
  for (const no of ["Hi, hang on", "Good morning, skip Lee", "Thanks, but not now", "", "Cool it", `Thanks${"!".repeat(500)} Do not send it`]) assert.equal(smallTalk(no), false, no);
});

test("a greeting ends an order on Home whose job does not wait any more", async () => {
  const h = harness();
  await says(h, "msg_1", `Email ${LEE} the offer`);
  await says(h, "msg_2", "Good morning");
  assert.equal(await sends(h, LEE, [HOME]), false);
});

test("a stop in a chat that is no main chat leaves the orders of that chat to its agent, and still reaches the jobs that left it", async () => {
  const h = await moved();
  await says(h, "msg_2", "Email sam@acme.test the plan", { callsOff: undefined, since: 1 });
  await says(h, "msg_3", "Not urgent, by the way", { callsOff: "jobs", since: 1 });
  assert.equal(await sends(h, "sam@acme.test", [HOME]), true);
  assert.equal(await sends(h), false);
});

test("a second order for the same person makes the one before it ask", async () => {
  const h = await moved();
  await says(h, "msg_2", `Email ${LEE} the plan`);
  assert.equal(await sends(h), false, "the one that waits on Home is not lent to the first job");
  await move(h, "msg_2", "thr_job2");
  assert.equal(await sends(h), false);
  assert.equal(await sends(h, LEE, ["thr_job2", HOME]), true, "the second job has its own");
});

const system = { id: "svc_host", kind: "service" as const, origin: "gate", depth: 0 };
const reads = (h: Harness, threadId: string) => h.call("gate.taint.mark", { threads: [threadId], source: "mail.message.list" }, system as never);

test("a stranger's words read on Home for a job stay with the job, whatever is typed on Home next", async () => {
  // thanks ends no order, so here only the mark stands between the stranger's words and the send
  for (const next of ["Good morning", "Thanks!"])
    for (const early of [false, true]) {
      const h = harness();
      await says(h, "msg_1", `Email ${LEE} the offer`);
      await reads(h, HOME);
      if (early) await says(h, "msg_2", next, { waiting: ["msg_1"] });
      await move(h, "msg_1");
      if (!early) await says(h, "msg_2", next);
      assert.equal(await sends(h), false, `${next}: ${early ? "typed before the job left" : "typed after it"}`);
    }
});

test("never ask: once a stranger's words are in a job, the order that waits on Home for another job does not cover it", async () => {
  const h = await moved();
  await says(h, "msg_2", `Email ${LEE} the plan`);
  const goes = async (job: string): Promise<boolean> => {
    await reads(h, job);
    const never = { person: alice.id, threads: [job, HOME] };
    return ((await h.call("gate.grants.take", { act: "send", targets: [LEE], never }, gate)) as { granted: boolean }).granted;
  };
  assert.equal(await goes(JOB), false, "that order is not for this job");
  await move(h, "msg_2", "thr_job2");
  assert.equal(await goes("thr_job2"), true, "the job it was given for has it");
});

test("a stranger's words the person has answered since do not mark the next job", async () => {
  const h = harness();
  await reads(h, HOME);
  h.advance?.(1000);
  await says(h, "msg_1", `Email ${LEE} the offer`);
  await move(h, "msg_1");
  assert.equal(await sends(h), true);
});

test("nobody moves or stops the order of somebody else", async () => {
  const h = harness();
  await says(h, "msg_1", `Email ${LEE} the offer`);
  await move(h, "msg_1", JOB, bob).catch((e: unknown) => assert.match(String(codeOf(e)), /^permission/));
  await h.call("gate.grants.ask", { threadId: HOME, messageId: "msg_9", asked: [], callsOff: "here" }, bob as never).catch((e: unknown) => assert.match(String(codeOf(e)), /^permission/));
  assert.equal(await sends(h, LEE, [HOME]), true);
});

test("words that call something off are heard in the person's own words only", () => {
  for (const yes of ["Stop", "don't send it", "Don\u2019t send it", "never mind", "Cancel that", "nicht senden", "n\u00e3o envie", "arr\u00eate"]) assert.equal(callsOff(yes), true, yes);
  for (const no of ["Look up what the lamp costs", "Message Noah that light 2 is on", "Email the notes to Lee", "> stop\nEmail Lee", "Who is Nora?"]) assert.equal(callsOff(no), false, no);
});

test("somebody who was taken out of the chat an order was given in does not take that order along", async () => {
  const h = harness();
  await says(h, "msg_1", `Email ${LEE} the offer`);
  h.callee("threads.get", (i: { threadId: string }) => {
    if (i.threadId === HOME) throw Object.assign(new Error("no such thread"), { error: { code: "validation.not_found" } });
    return { thread: { threadId: i.threadId } };
  });
  await assert.rejects(move(h, "msg_1"), (e) => codeOf(e) === "permission.no_grant");
  assert.equal(await sends(h, LEE, [JOB]), false);
});
