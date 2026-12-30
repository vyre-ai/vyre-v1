// One matter, one agent, on a real server: two agents get the same thing to tell the same person. One holds it, the other is told who has it, and exactly one text leaves. Also after a restart, and when both start at once.
import test from "node:test";
import assert from "node:assert/strict";
import { NUM, TO, SCOUT, HELPER, call, card, clean, dataDir, mailbox, ok, open, server, setUp, text, yes } from "./matter-rig.ts";
import type { Answer } from "./matter-rig.ts";

test("two agents, one person to tell: one holds it, the other is told who, one text leaves, also after a restart", { timeout: 180_000 }, async () => {
  const sent = { texts: 0 };
  const dir = dataDir();
  let d = await server(dir, sent);
  try {
    await setUp(d);
    const first = await text(d, SCOUT, "a");
    assert.equal(first.data["status"], "held", JSON.stringify(first));
    // a text has no subject: the second agent waits for a person, who is told who else is writing
    const second = await text(d, HELPER, "b");
    assert.equal(second.data["status"], "held", JSON.stringify(second));
    assert.match(await card(d, second.data["taskId"]), /is writing, or wrote in the last day, to \+14155550100/);
    await ok(d, "/v1/tasks/act", { taskId: second.data["taskId"], action: "reject" });

    await d.stop();
    d = await server(dir, sent);
    const after = await text(d, HELPER, "c");
    assert.match(await card(d, after.data["taskId"]), /to \+14155550100/, "a restart forgets nothing");
    await ok(d, "/v1/tasks/act", { taskId: after.data["taskId"], action: "reject" });

    assert.equal((await yes(d, first.data["taskId"])).status, 200);
    const end = Date.now() + 30_000;
    while (sent.texts === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    assert.equal(sent.texts, 1);
    assert.equal((await text(d, HELPER, "d")).data["status"], "held", "and after it left, the second still waits for a yes");
    assert.equal(sent.texts, 1);
  } finally {
    await d.stop();
  }
});

test("both start at the same moment: two agents, one email each on the same subject, exactly one gets it", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const mail = await mailbox(d);
    const both = await Promise.all([mail(SCOUT, "ana@acme.test", "Visit"), mail(HELPER, "ana@acme.test", "Re: visit")]);
    assert.deepEqual(both.map((r) => r.data["status"] ?? r.status).sort(), [422, "held"], JSON.stringify(both));
    assert.match(both.find((r) => r.status === 422)!.error?.message ?? "", /is already writing to ana@acme.test about this\./);
    assert.equal((await open(d)).length, 1);
  } finally {
    await d.stop();
  }
});

test("a text the phone company refuses leaves nobody locked out", { timeout: 120_000 }, async () => {
  const sent = { texts: 0, refuse: true };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const first = await text(d, SCOUT, "a");
    assert.equal((await yes(d, first.data["taskId"])).status, 502);
    assert.equal(sent.texts, 0);
    await ok(d, "/v1/tasks/act", { taskId: first.data["taskId"], action: "reject" });
    const second = await text(d, HELPER, "b");
    assert.equal(second.data["status"], "held", JSON.stringify(second));
    assert.doesNotMatch(await card(d, second.data["taskId"]), /is writing, or wrote/);
  } finally {
    await d.stop();
  }
});

test("a waiting email changed to go to somebody else: the new person is held, the first one is free", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const mail = await mailbox(d);
    const first = await mail(SCOUT, "ana@acme.test", "Visit");
    const hold = d.db!.all("SELECT id FROM gate_holds WHERE task_id = ?", first.data["taskId"] as string)[0] as { id: string };
    await ok(d, "/v1/gate/holds/revise", { taskId: first.data["taskId"], holdId: hold.id, body: "Hello there", to: ["bob@acme.test"], idempotencyKey: "edit-1" });
    assert.equal((await mail(HELPER, "bob@acme.test", "Visit")).status, 422, "the new person is held while the card waits");
    assert.equal((await mail(HELPER, "ana@acme.test", "Visit")).data["status"], "held", "the first person is free");
    assert.equal((await yes(d, first.data["taskId"])).status, 200);
  } finally {
    await d.stop();
  }
});

test("turning the card down frees the matter for the other agent", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const first = await text(d, SCOUT, "a");
    await ok(d, "/v1/tasks/act", { taskId: first.data["taskId"], action: "reject" });
    const second = await text(d, HELPER, "b");
    assert.equal(second.data["status"], "held", JSON.stringify(second));
  } finally {
    await d.stop();
  }
});

test("two texts in the same second both wait, and the later card says who else is writing", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const both = await Promise.all([text(d, SCOUT, "a"), text(d, HELPER, "b")]);
    const cards = await Promise.all(both.map((r) => card(d, r.data["taskId"])));
    assert.equal(cards.filter((c) => /is writing, or wrote/.test(c)).length, 1, JSON.stringify(both));
  } finally {
    await d.stop();
  }
});

test("an email to an address on the do not send list reaches nobody, so the other agent can still write", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const mail = await mailbox(d);
    await ok(d, "/v1/contacts/suppression/add", { channel: "email", addresses: ["ana@acme.test"], reason: "manual" });
    const first = await mail(SCOUT, "ana@acme.test", "Visit");
    assert.equal(first.data["status"], "held", JSON.stringify(first));
    assert.equal((await yes(d, first.data["taskId"])).status, 200);
    await clean(d, await mail(HELPER, "ana@acme.test", "Visit"));
  } finally {
    await d.stop();
  }
});

test("a text the phone company refuses, sent straight to it, leaves nobody locked out", { timeout: 120_000 }, async () => {
  const sent = { texts: 0, refuse: true };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const direct = (token: string): Promise<Answer> => call(d, "/v1/twilio/sms/send", { numberId: NUM, from: "+14155550199", to: TO, body: "Your visit is at ten", idempotencyKey: `t-${token}` }, token);
    const first = await direct(SCOUT);
    assert.equal(first.data["status"], "held", JSON.stringify(first));
    assert.notEqual((await yes(d, first.data["taskId"])).status, 200);
    await ok(d, "/v1/tasks/act", { taskId: first.data["taskId"], action: "reject" });
    await clean(d, await direct(HELPER));
  } finally {
    await d.stop();
  }
});

test("a text stopped by the sending limit leaves nobody locked out", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    await ok(d, "/v1/settings/set_space", { key: "send.cap", value: 1 });
    const other = await call(d, "/v1/telephony/send_sms", { numberId: NUM, to: "+14155550111", body: "Hello", idempotencyKey: "o" }, SCOUT);
    assert.equal((await yes(d, other.data["taskId"])).status, 200);
    const first = await text(d, SCOUT, "a");
    assert.notEqual((await yes(d, first.data["taskId"])).status, 200, "over the limit");
    await ok(d, "/v1/tasks/act", { taskId: first.data["taskId"], action: "reject" });
    await clean(d, await text(d, HELPER, "b"));
  } finally {
    await d.stop();
  }
});

test("a text sent straight to the phone company and said yes to still holds the person", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const direct = (token: string): Promise<Answer> => call(d, "/v1/twilio/sms/send", { numberId: NUM, from: "+14155550199", to: TO, body: "Your visit is at ten", idempotencyKey: `s-${token}` }, token);
    const first = await direct(SCOUT);
    assert.equal(first.data["status"], "held", JSON.stringify(first));
    assert.equal((await yes(d, first.data["taskId"])).status, 200);
    assert.equal(sent.texts, 1);
    const second = await direct(HELPER);
    assert.match(await card(d, second.data["taskId"]), /is writing, or wrote/);
  } finally {
    await d.stop();
  }
});
