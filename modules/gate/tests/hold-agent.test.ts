// The question when an agent wants to change an agent: which one, what would change, and which account would pay, in names the person who is asked may see.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, type Harness } from "../fixtures/db.ts";
import { hostCalls } from "../impl.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";

interface Card { wants?: string; rows?: { label: string; text: string }[] }
const world = (): Harness => {
  const h = harness({ readAs: true });
  h.callee("agents.get", (i: { agentId: string }) => {
    if (i.agentId === "agt_shut") throw new Error("not found");
    return { agent: { name: i.agentId === bot.id ? "Mira" : "Lab" } };
  });
  h.callee("providers.list", () => ({
    providers: [
      { handle: "#Dana_Max", name: "Claude", itemName: "Dana Claude Max", scope: "mine", identity: "dana@example.com" },
      { handle: "#Team_Key", name: "Anthropic", scope: "shared" },
    ],
  }));
  h.callee("access.principals.get", () => ({ principal: { name: "Mira", owner: alice.id } }));
  h.callee("settings.public_of", () => ({ timezone: "Asia/Bangkok" }));
  return h;
};
const cardOf = async (patch: Record<string, unknown>, agentId = "agt_lab"): Promise<{ wants: string; rows: Record<string, string> }> => {
  const h = world();
  await h.call("gate.park", parkInput({ capName: "agents.update", input: { agentId, patch, idempotencyKey: "k" }, act: "authority" }), as(bot));
  const card = (h.callsTo("tasks.create")[0]!.input as { blocks: { data: Card }[] }).blocks[0]!.data;
  return { wants: card.wants ?? "", rows: Object.fromEntries((card.rows ?? []).map((r) => [r.label, r.text])) };
};

test("one account for a teammate: the question names the teammate and the account, and says everybody who chats with it uses it", async () => {
  const { wants, rows } = await cardOf({ accountPolicy: "key", accountKey: "#Dana_Max" });
  assert.equal(wants, "change which account pays for Lab");
  assert.deepEqual(rows, { Agent: "Lab", "Who pays": "One account, for everybody who chats with it", Account: "Dana Claude Max (yours)" });
});

test("a shared account, the ones after it, and back to whoever asks", async () => {
  const one = await cardOf({ workKey: "#Team_Key", accountFallback: ["#Team_Key", "#Dana_Max"] });
  assert.equal(one.rows["Account for its own work"], "Anthropic (shared)");
  assert.equal(one.rows["If that one runs out"], "Anthropic (shared), then Dana Claude Max (yours)");
  const back = await cardOf({ accountPolicy: "asker", accountKey: null });
  assert.equal(back.rows["Who pays"], "Whoever asks, with their own account");
  assert.equal(back.rows["Account"], "None", "a thing that is taken away is on the card too");
});

test("an account the person can not see is said to be one, with the name the call gave", async () => {
  assert.equal((await cardOf({ accountKey: "#Ben_Key" })).rows["Account"], "#Ben_Key, which you can not see");
});

test("any other change names the agent, and every part of it has a row", async () => {
  const { wants, rows } = await cardOf({ model: "claude-opus-4-5", limits: { dayCostMicros: 5_000_000, turnsPerDay: 40 }, toolsAllowed: [], odd: "x\u202ey" });
  assert.equal(wants, "change Lab");
  assert.deepEqual(rows, { Agent: "Lab", Model: "claude-opus-4-5", Limits: "Daily limit $5\nTurns a day 40", "Tools it may use": "None", Odd: "x\\u202ey" });
});

test("an account together with something else is not said to be only about the account", async () => {
  assert.equal((await cardOf({ accountKey: "#Team_Key", toolsAllowed: ["vault"] })).wants, "change Lab");
});

test("an agent that changes itself, and an agent the person can not see", async () => {
  assert.equal((await cardOf({ accountKey: "#Team_Key" }, bot.id)).wants, "change which account pays for it");
  assert.equal((await cardOf({ name: "Max" }, bot.id)).wants, "change its own settings");
  const shut = await cardOf({ name: "Max" }, "agt_shut");
  assert.equal(shut.wants, "change an agent");
  assert.equal(shut.rows["Agent"], "agt_shut");
});

test("a card that is passed on does not tell the next reader the name of a private account", async () => {
  const h = world();
  h.callee("providers.list", (_i: unknown, who: { id: string }) => ({ providers: who.id === alice.id ? [{ handle: "#Dana_Max", name: "Claude", itemName: "Dana Claude Max", scope: "mine" }] : [] }));
  await h.call("gate.park", parkInput({ capName: "agents.update", input: { agentId: "agt_lab", patch: { accountKey: "#Dana_Max" } }, act: "authority" }), as(bot));
  const told = await hostCalls["gate.card_for"](h.ctxFor(null, alice), { taskId: "tsk_g1", to: { kind: "person", id: "usr_ben" }, readers: [] });
  const rows = JSON.stringify(told.rows);
  assert.match(rows, /which not everybody who reads this can see/);
  assert.equal(rows.includes("Dana Claude Max"), false);
});

test("one account for everybody without saying which: nobody is asked, and the agent is told what is missing", async () => {
  const h = world();
  const park = (patch: Record<string, unknown>) => h.call("gate.park", parkInput({ capName: "agents.update", input: { agentId: "agt_lab", patch }, act: "authority" }), as(bot));
  for (const patch of [{ accountPolicy: "key" }, { accountPolicy: "key", accountKey: null }]) await assert.rejects(park(patch), /Say which account pays/);
  assert.equal(h.callsTo("tasks.create").length, 0);
  h.callee("agents.get", () => ({ agent: { name: "Lab", accountKey: "#Team_Key" } }));
  await park({ accountPolicy: "key" });
  assert.equal(h.callsTo("tasks.create").length, 1, "the account it already has is enough");
});
