// An automation's mail to several people goes to each of them once per step, however often the step is tried: by itself, by a person's Retry, or after a yes. A repeat somebody chose mails everybody.
import test from "node:test";
import assert from "node:assert/strict";
import { stack, PERSON } from "../modules/mail/tests/send.gate.test.ts";
import { sendIn } from "../modules/mail/tests/send.rig.test.ts";
import { setMailLinksHost } from "../modules/mail/handlers/unsubscribe.ts";
import { harness } from "../modules/runs/fixtures/db.ts";
import { engine, newRun } from "../modules/runs/fixtures/seed.ts";
import { drive } from "../modules/runs/handlers/engine.ts";
import type { Executor, PlanStep } from "../modules/runs/handlers/engine.ts";

const PAT = "pat@acme.test";
const LEE = "lee@acme.test";
const MAIL: PlanStep = { id: "mail" };

/** Pat and Lee on one mail step. The provider turns away the calls whose number is in `no`. */
function office(no: number[]) {
  setMailLinksHost({ publicBase: "https://harbor.vyre.run/" });
  const s = stack();
  const inner = s.r.ctx.call;
  let n = 0;
  s.r.ctx.call = async (cap: never, i: never) => {
    if ((cap as string) === "resend.send_email" && no.includes(++n)) s.r.state.failNext = "provider.rate_limited";
    return inner(cap, i);
  };
  const got = (a: string) => s.r.calls("resend.send_email").filter((c) => String(c.input.to) === a).length;
  const mail = async (key: string, once?: string, to: string[] = [PAT, LEE]) => {
    const input = sendIn({ holdFor: 0, unsubscribe: true, to: to.map((address) => ({ address })), idempotencyKey: key });
    const r = await s.invoke("mail.send", input, s.as(PERSON, once === undefined ? {} : { once }));
    return (r as { output: Record<string, unknown> }).output;
  };
  const exec: Executor = async (_step, c) => ({ output: await mail(c.key, c.once) });
  const h = harness();
  const start = async () => (await h.call("runs.start", newRun({}), engine)).runId as string;
  const go = (id: string, plan: PlanStep[] = [MAIL], run: Executor = exec) => h.engineRun(engine, (ctx) => drive(ctx, id, plan, run));
  const retry = async (runId: string, fromStep?: string) =>
    (await h.call("runs.retry", { runId, ...(fromStep ? { fromStep } : {}) }, engine)).runId as string;
  return { s, h, got, mail, exec, start, go, retry };
}
const both = (o: ReturnType<typeof office>) => [o.got(PAT), o.got(LEE)];

// The rig counts a call the provider turned away, so Lee's number holds the try that failed too.
test("a step that tries again by itself mails only the person who missed it", async () => {
  const o = office([2]);
  const r = await o.go(await o.start(), [{ id: "mail", retry: { max: 1, backoff: "none", baseMs: 0 } }]);
  assert.equal(r.status, "succeeded");
  assert.deepEqual(both(o), [1, 2]);
});

test("a person's Retry, and a Retry of that one, mails only the person who missed it", async () => {
  const o = office([2, 3]);
  const first = await o.start();
  assert.equal((await o.go(first)).status, "failed");
  const second = await o.retry(first);
  assert.equal((await o.go(second)).status, "failed");
  const third = await o.retry(second);
  assert.equal((await o.go(third)).status, "succeeded");
  assert.deepEqual(both(o), [1, 3]);
});

test("repeating a mail step that went through mails everybody again, and a try of that repeat does not", async () => {
  const o = office([4]);
  const plan: PlanStep[] = [MAIL, { id: "later" }];
  let broken = true;
  const run: Executor = async (step, c) => {
    if (step.id === "mail") return o.exec(step, c);
    if (broken) throw new Error("not yet");
    return { output: {} };
  };
  const first = await o.start();
  assert.equal((await o.go(first, plan, run)).status, "failed");
  assert.deepEqual(both(o), [1, 1]);
  broken = false;
  const again = await o.retry(first, "mail");
  assert.equal((await o.go(again, plan, run)).status, "failed");
  assert.deepEqual(both(o), [2, 2]);
  assert.equal((await o.go(await o.retry(again), plan, run)).status, "succeeded");
  assert.deepEqual(both(o), [2, 3]);
});

test("a replay is somebody's own choice and has its own mark", async () => {
  const o = office([]);
  const seen: (string | undefined)[] = [];
  const note: Executor = async (_s, c) => (seen.push(c.once), { output: {} });
  const first = await o.start();
  await o.go(first, [MAIL], note);
  const re = (await o.h.call("runs.replay", { runId: first }, engine)).runId as string;
  await o.go(re, [MAIL], note);
  assert.deepEqual(seen, [`${first}:mail`, `${re}:mail`]);
});

test("another round of a loop is another mail", async () => {
  const o = office([]);
  await o.mail("k1", "run_a:mail");
  await o.mail("k2", "run_a:mail#2");
  assert.deepEqual(both(o), [2, 2]);
});

test("the same request again, now with one of its two people left, does not mail that person twice", async () => {
  const o = office([2]);
  await assert.rejects(o.mail("same"));
  await o.mail("same", undefined, [PAT]);
  assert.deepEqual(both(o), [1, 1]);
});

test("a step that had one person left and a new key does not mail that person twice", async () => {
  const o = office([]);
  const a = await o.mail("k1", "run_a:mail", [PAT]);
  const b = await o.mail("k2", "run_a:mail", [PAT]);
  assert.deepEqual([o.got(PAT), b.messageId], [1, a.messageId]);
});

test("a mail that ended failed or was called back does not count as having it", async () => {
  for (const status of ["failed", "cancelled"]) {
    const o = office([]);
    const a = await o.mail("k1", "run_a:mail", [PAT]);
    o.s.r.h.ctx.db.run("UPDATE mail_message SET status = ? WHERE id = ?", status, a.messageId as string);
    await o.mail("k2", "run_a:mail", [PAT]);
    assert.equal(o.got(PAT), 2, status);
    await o.mail("k3", "run_a:mail", [PAT]);
    assert.equal(o.got(PAT), 2, `${status}: the second one counts`);
  }
});

test("a key a caller makes up can not pass for a step's mark", async () => {
  const o = office([]);
  await o.mail(`run_a:mail:${PAT}`, undefined, [PAT]);
  await o.mail("k2", "run_a:mail", [PAT]);
  assert.equal(o.got(PAT), 2);
});

test("the provider took the mail and only its answer was lost: a step that tries again by itself does not mail it a second time", async () => {
  const o = office([]);
  const inner = o.s.r.ctx.call;
  let lost = false;
  o.s.r.ctx.call = async (cap: never, i: never) => {
    const answer = await inner(cap, i);
    if ((cap as string) !== "resend.send_email" || lost) return answer;
    lost = true;
    throw Object.assign(new Error("the answer was lost"), {
      error: { code: "provider.network", message: "Resend could not be reached.", retryable: true },
    });
  };
  const id = await o.start();
  const run: Executor = async (_step, c) => ({ output: await o.mail(c.key, c.once, [PAT]) });
  const r = await o.go(id, [{ id: "mail", effects: "outward", retry: { max: 2, backoff: "none", baseMs: 0 } }], run);
  assert.equal(o.got(PAT), 1, "one mail");
  assert.equal(r.status, "failed");
});
