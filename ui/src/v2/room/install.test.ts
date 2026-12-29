// Pressing Install in the chat: what runs beside an agent goes to the agent that asked, and the card says so before the press.
import test from "node:test";
import assert from "node:assert/strict";
import type { SurfaceCtx } from "../surface.ts";
import { installActs } from "./install-live.ts";
import { createInstalls, installMessage, installView } from "./install.ts";
import type { Plan } from "./install.ts";
import type { CardState } from "./view.ts";

const base = { id: "m1", day: "Today", at: "10:00" };
const planOf = (kind: string): Plan => ({ planId: "ins_1", kind, name: "ledger", summary: "Reads the ledger.", repo: "harbor/ledger", commit: "abc", state: "planned", needs: { domains: [], vaultKeys: [], files: [] } }) as unknown as Plan;
const askOf = (more: object = {}) => installMessage({ type: "install_plan", data: { planId: "ins_1", name: "ledger", ...more } }, base, "agt_mira")!;

async function pressed(kind: string, more: object = {}) {
  const sent: Record<string, unknown>[] = [];
  const state = { holds: {}, people: new Map([["agt_mira", { name: "Mira" }]]), plans: { ins_1: planOf(kind) } } as unknown as CardState;
  const map = installActs["room.install.apply"] as { input: (i: unknown) => Record<string, unknown> };
  const ctx = { data: { act: async (_: string, input: unknown) => void sent.push(map.input(input)) } } as unknown as SurfaceCtx;
  const ask = askOf(more);
  const card = JSON.stringify(installView(state, ask, null));
  await createInstalls(ctx, state, () => undefined, () => true).press(ask, true);
  return { sent: sent[0]!, card, done: state.holds["ins_1"]!.result };
}

for (const kind of ["mcp_local", "mcp_remote", "plugin"])
  test(`${kind}: it is installed for the agent that asked, and the card names it`, async () => {
    const r = await pressed(kind);
    assert.deepEqual([r.sent["for"], r.sent["agentId"]], ["agent", "agt_mira"]);
    assert.match(r.card, /Install ledger for Mira\?/);
    assert.equal(r.done, "Installed ledger for Mira.");
  });

test("a skill is still installed for the person", async () => {
  const r = await pressed("skill");
  assert.deepEqual([r.sent["for"], "agentId" in r.sent], ["me", false]);
  assert.match(r.card, /Install ledger\?/);
});

test("an update goes where the old one is, and names no agent", async () => {
  const r = await pressed("mcp_local", { update: true });
  assert.deepEqual([r.sent["for"], "agentId" in r.sent], ["me", false]);
  assert.match(r.card, /Update ledger\?/);
});
