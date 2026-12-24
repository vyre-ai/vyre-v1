// Somebody leaves by themselves while saving an agent's new owner fails: once, and every time.
import assert from "node:assert/strict";
import { call } from "./memory-live-kit.ts";
import { ok } from "./member-key-kit.ts";
import { breaks, lines, live, openAgent, ownerOf, repaired } from "./support/person-leaves-world.ts";

live("a save that fails once does not leave an agent behind when its person leaves", async (d, w) => {
  const id = await openAgent(d, w);
  // the first move of any agent fails and every later one works: the count of tries is kept outside the write that is undone
  const db = d.db!;
  const run = db.run.bind(db);
  let failed = 0;
  db.run = ((sql: string, ...a: never[]) => {
    if (/^\s*UPDATE agents_agent SET "ownerId"/.test(sql) && failed++ === 0) throw new Error("disk trouble");
    return run(sql, ...a);
  }) as typeof db.run;
  await ok(d, w.dana.token, "spaces.leave", { confirm: true, idempotencyKey: "leave-once" });
  assert.ok(failed > 1, "the fault was real, and it was tried again");
  assert.equal((await w.state()).helperOf, w.eli.personId);
  assert.notEqual(ownerOf(w, id), w.dana.personId);
});

live("an agent that can not be handed on is not called the owner's: they hear that it stayed behind", async (d, w) => {
  const id = await openAgent(d, w);
  breaks(d, `"ownerId" ON agents_agent WHEN OLD.name IN ('OpenDesk', 'ChatOnly')`);
  await ok(d, w.dana.token, "spaces.leave", { confirm: true, idempotencyKey: "leave-stuck" });
  await w.state();
  assert.equal(ownerOf(w, id), w.dana.personId, "the fault was real");
  assert.deepEqual(lines(w), ["dana left, but OpenDesk could not be handed to you. It is paused."], "and nothing about the private one");
  // the owner can still get it: removing the person once more hands on what stayed
  repaired(d);
  const again = await call(d, "members.remove", { personId: w.dana.personId, plan: [{ kind: "agents", action: "reassign", to: "usr_olivia" }], idempotencyKey: "rescue" });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.equal(ownerOf(w, id), "usr_olivia");
});
