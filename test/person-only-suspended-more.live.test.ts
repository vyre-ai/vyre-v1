// The second half of person-only-suspended.live.test.ts, in a file of its own so neither runs long: a lost Google or Microsoft sign-in, and a daily job handed to somebody who is then suspended.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { connect, seededDir } from "./memory-live-kit.ts";
import { api, ok } from "./member-key-kit.ts";
import { Month } from "./support/month.ts";
import { bootMailWorld, setSignInApp, signInAs, unlockVault, until } from "./support/mail-world.ts";
import { mine, unseen } from "./support/suspended-scene.ts";

for (const [provider, email, client] of [
  ["google", "ana@gmail.test", { id: "live-client.apps.googleusercontent.com", secret: "live-client-secret-GOCSPX" }], // secret-scan: fake
  ["microsoft", "ana@outlook.test", { id: "11111111-2222-3333-4444-555555555555", secret: "live-ms-secret~Q8" }], // secret-scan: fake
] as const)
  test(`${provider} sign-in`, async () => {
    const w = await bootMailWorld({ kind: "team" });
    try {
      await unlockVault(w);
      w.fake.open(provider, email, [{ from: "pat@acme.test", subject: "Hi", text: "Hello" }]);
      await setSignInApp(w, provider, client);
      const ana = await w.join("ana");
      const bo = await w.join("bo");
      const { mailboxId } = await signInAs(w, ana, provider, email);
      await until(async () => { await w.d.hooks?.pump?.(); return (await ana.call("mail.message.list", { mailboxId })).data.messages?.length ? true : null; }, "the first mail");
      w.fake.revoke(email);
      w.clock.t += 2 * 3_600_000;
      await ana.ok("mail.sync_now", { mailboxId });
      const ask = await mine(w.d, ana.token, /^Sign in to /);
      // it is in no project, so it is hers alone
      await unseen({ d: w.d, owner: w.owner.token, asked: { id: ana.id, token: ana.token }, others: [bo.token] }, ask.id);
    } finally {
      await w.stop();
    }
  });

test("a handed-on daily job is private: nobody finds its item, and the job stays off", async () => {
  const O = "usr_olivia", N = "usr_noah";
  const dir = seededDir();
  const m = new Month(dir, 50);
  await m.start();
  try {
    await connect(m.d);
    const agentId = (await ok(m.d, O, "agents.create", { name: "Ann" })).agent.agentId as string;
    const { routineId } = (await ok(m.d, O, "agents.routine.save", { agentId, title: "Daily", cron: "0 9 * * *", prompt: "Send the numbers." })).routine as { routineId: string };
    await ok(m.d, O, "agents.routine.delegate", { agentId, routineId, to: { kind: "person", id: N } });
    const taskId = await until(async () => m.rows<{ taskId: string }>("SELECT taskId FROM agents_routine_ask WHERE routineId = ? AND state = 'open'", routineId)[0]?.taskId ?? null, "the item");
    await ok(m.d, O, "members.suspend", { personId: N, reason: "away" });
    for (const who of [O, "usr_adam"]) {
      for (const cap of ["tasks.get", "tasks.archive", "tasks.delete", "tasks.unarchive", "tasks.restore"]) assert.notEqual((await api(m.d, who, cap, { taskId })).status, 200, `${cap} by ${who}`);
      assert.ok(!JSON.stringify(await ok(m.d, who, "tasks.list", { scope: "all" })).includes(taskId), `${who} finds it in the list`);
    }
    assert.equal(m.rows<{ enabled: number }>("SELECT enabled FROM agents_routine WHERE id = ?", routineId)[0]?.enabled, 0);
  } finally {
    await m.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
