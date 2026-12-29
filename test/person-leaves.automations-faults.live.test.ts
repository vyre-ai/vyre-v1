// The automations of somebody who is gone, when something goes wrong on the way: the new owner leaves too, saving fails while a person leaves by themselves, and one that cannot be moved at an upgrade.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { api, ok } from "./member-key-kit.ts";
import { boot, seededDir } from "./memory-live-kit.ts";
import { live, world, type World } from "./support/person-leaves-world.ts";

const ADD = { id: "n1", key: "records.create", input: { type: "contact", fields: { name: "From outside" } } };
/** One of Dana's own behind a web address, on. */
async function hers(d: Daemon, w: World, name: string): Promise<string> {
  const made = await ok(d, w.dana.token, "automations.create", { name, definition: { triggers: [{ key: "webhook" }], nodes: [ADD] } });
  await ok(d, w.dana.token, "automations.set_enabled", { automationId: made.automation.id, enabled: true });
  return String(made.automation.id);
}
const fault = (d: Daemon, on: string, when = ""): void =>
  void d.db!.run(`CREATE TRIGGER zz_fault BEFORE ${on} ON automations_defs ${when} BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`);
const repaired = (d: Daemon): void => void d.db!.run("DROP TRIGGER zz_fault");
const row = (d: Daemon, id: string): unknown[] => {
  const r = (d.db!.all("SELECT owner_id, status FROM automations_defs WHERE id = ?", id) as { owner_id: string; status: string }[])[0]!;
  return [r.owner_id, r.status];
};
async function told(d: Daemon, token: string): Promise<{ title: string; state: string }[]> {
  await d.hooks?.pump?.();
  return ((await ok(d, token, "tasks.list", { scope: "mine", limit: 200 })).tasks as { title: string; state: string }[]).filter((t) => /yours now/.test(t.title));
}
const until = async (what: string, is: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 100; i++) {
    if (await is()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`never happened: ${what}`);
};
/** The Space's owner, who made the first agent. */
const me = (w: World): string => String(w.rows("SELECT ownerId FROM agents_agent WHERE id = ?", w.agent.id)[0]!["ownerId"]);
/** The owner can open it, turn it on and delete it. */
async function theirs(d: Daemon, id: string): Promise<void> {
  for (const [cap, input] of [["automations.get", {}], ["automations.set_enabled", { enabled: true }], ["automations.delete", {}]] as const)
    assert.equal((await api(d, d.token, cap, { automationId: id, ...input })).status, 200, cap);
}

live("the new owner leaves too: their task closes, and the next owner has one that turning it on finishes", async (d, w) => {
  const id = await hers(d, w, "Hop");
  await ok(d, d.token, "members.remove", { personId: w.dana.personId, plan: [{ kind: "automations", action: "reassign", to: w.eli.personId }] });
  assert.equal((await told(d, w.eli.token)).length, 1);
  await ok(d, d.token, "members.remove", { personId: w.eli.personId, plan: [] });
  const open = (await told(d, d.token)).filter((t) => t.state !== "done");
  assert.equal(open.length, 1, JSON.stringify(open));
  assert.match(open[0]!.title, /^eli/);
  await ok(d, d.token, "automations.set_enabled", { automationId: id, enabled: true });
  assert.deepEqual((await told(d, d.token)).filter((t) => t.state !== "done"), []);
});

for (const [what, on] of [["pausing it", "INSERT"], ["giving it an owner", 'UPDATE OF "owner_id"']] as const)
  live(
    `somebody leaves by themselves and ${what} fails: they get out, and it is handed on soon after`,
    async (d, w) => {
      const id = await hers(d, w, "Mine");
      const to = me(w);
      fault(d, on);
      await ok(d, w.dana.token, "spaces.leave", { confirm: true });
      assert.equal((await w.state()).answersDana, false, "nobody is kept from leaving");
      assert.equal(row(d, id)[0], w.dana.personId, "the fault really held it up");
      repaired(d);
      await until("handed on", () => row(d, id)[0] === to);
      assert.deepEqual(row(d, id), [to, "paused"]);
      // the task is made after the new owner is set, so it can come a moment later
      await until("the owner is told", async () => (await told(d, d.token)).length > 0);
      assert.equal((await told(d, d.token)).length, 1, "the owner is told once");
      await theirs(d, id);
    },
    { intervals: { fast: 3_600_000, slow: 300, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 } },
  );

test("one that cannot be moved at a start does not hold up the others, and the next start moves it", { timeout: 240_000 }, async (t) => {
  const dir = seededDir();
  const start = () => boot(dir, undefined, undefined, { now: () => Date.now() });
  let d = await start();
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const w = await world(d);
  const to = me(w);
  const [a, b, c] = [await hers(d, w, "A"), await hers(d, w, "B"), await hers(d, w, "C")];
  // a failure while she leaves, and the server stops before it is tried again
  fault(d, "INSERT");
  await ok(d, w.dana.token, "spaces.leave", { confirm: true });
  repaired(d);
  assert.deepEqual([a, b, c].map((id) => row(d, id)), Array(3).fill([w.dana.personId, "on"]));
  fault(d, "INSERT", "WHEN NEW.name = 'A'");
  await d.stop();
  d = await start();
  assert.deepEqual([a, b, c].map((id) => row(d, id)), [[w.dana.personId, "on"], [to, "paused"], [to, "paused"]]);
  repaired(d);
  await d.stop();
  d = await start();
  assert.deepEqual(row(d, a), [to, "paused"]);
  await theirs(d, a);
  // what the new owner turned on stays on at the next start
  await ok(d, d.token, "automations.set_enabled", { automationId: b, enabled: true });
  await d.stop();
  d = await start();
  assert.deepEqual(row(d, b), [to, "on"]);
});
