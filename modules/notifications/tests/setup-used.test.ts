// The giver's catch-up: each authority act an agent did under their setup grant is one digest line to the giver, naming the agent and what it did in words, and to nobody else.
// @reads /modules/notifications/migrations/0001_notifications_state.sql
// @reads /modules/notifications/migrations/0002_settings_effects.sql
// @reads /modules/notifications/migrations/0004_fanout_sent.sql
// @reads /modules/notifications/migrations/0005_fanout_email.sql
// @reads /modules/notifications/migrations/0006_email_record.sql
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, svc } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

const sender = as(svc);
const items = (h: Harness, to: string): Array<{ kind: string; title: string }> =>
  h.sqlite.prepare("SELECT kind, title FROM notifications_items WHERE person = ? AND kind = 'setup.used' ORDER BY rowid").all(to).map((r) => ({ ...r })) as Array<{
    kind: string;
    title: string;
  }>;
const used = (over: Record<string, unknown> = {}) => ({
  id: `evt_${String(over["at"] ?? 1)}_${String(over["cap"] ?? "x")}`,
  name: "mcp.setup_used",
  payload: { agentId: "agt_simba", giver: alice.id, cap: "access.groups.create", did: "Added a group", at: 1, ...over },
});

test("the giver gets a digest line for each act, naming the agent and what it did; nobody else does", async () => {
  const h = harness();
  h.callee("access.principals.get", () => ({ principal: { name: "Simba" } }));
  const fan = consumers["notifications.fanout"];
  assert.ok(fan.on.includes("mcp.setup_used"), "the fanout reads the event");
  const ctx = h.ctxFor(null, sender);
  await fan.run(ctx, used({ at: 1 }) as never);
  await fan.run(ctx, used({ at: 2, cap: "vault.folders.create", did: "Added a folder" }) as never);
  assert.deepEqual(items(h, alice.id), [
    { kind: "setup.used", title: "Your setup grant: Simba added a group" },
    { kind: "setup.used", title: "Your setup grant: Simba added a folder" },
  ]);
  assert.deepEqual(items(h, bob.id), [], "not the other admin");
});

test("an event with no person as the giver files nothing", async () => {
  const h = harness();
  h.callee("access.principals.get", () => ({ principal: { name: "Simba" } }));
  const fan = consumers["notifications.fanout"];
  await fan.run(h.ctxFor(null, sender), used({ giver: "svc_host" }) as never);
  assert.deepEqual(items(h, alice.id), []);
  assert.equal((h.sqlite.prepare("SELECT COUNT(*) AS n FROM notifications_items WHERE kind = 'setup.used'").get() as { n: number }).n, 0);
});
