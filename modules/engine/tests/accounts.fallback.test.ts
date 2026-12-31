// Golden 10 (key failure fallback), the account part: a key fails, the backup key serves the turn, then nothing is left and the run waits in Needs you.
import test from "node:test";
import assert from "node:assert/strict";
import { onAccountFailure, resolveAccount } from "../../../agent/src/accounts/index.ts";
import type { AccountRow, ResolveRequest } from "../../../agent/src/accounts/index.ts";
import type { AccountQuery } from "../../../agent/src/turn-engine/index.ts";
import { createLimitSwitch } from "../switch-on-limit.ts";

const row = (o: Partial<AccountRow> & { ref: string }): AccountRow => ({
  driver: "anthropic",
  provider: "anthropic",
  kind: "api_key",
  title: o.ref,
  mine: false,
  ownerId: null,
  status: "ok",
  lastProbeAt: null,
  spaceMayUse: false,
  ...o,
});
const DANA_KEY = row({ ref: "#Dana_Anthropic", mine: true, ownerId: "usr_dana" });
const TEAM_KEY = row({ ref: "#Team_Anthropic_Key" });
const BACKUP2 = row({ ref: "#Team_Backup_Key" });
const base = (over: Partial<ResolveRequest> = {}): ResolveRequest => ({
  starter: "usr_dana",
  trigger: "message",
  agent: { accountPolicy: "asker", provider: "anthropic" },
  backupRefs: ["#Team_Anthropic_Key"],
  policy: "any",
  accounts: [DANA_KEY, TEAM_KEY, BACKUP2],
  onServer: true,
  ...over,
});

test("golden 10: key failure uses the backup key, then the run waits in Needs you", () => {
  const trace: string[] = [];
  const req = base();

  const first = resolveAccount(req);
  trace.push(`resolve -> ${first.accountRef} (${first.reason})`);
  assert.deepEqual([first.accountRef, first.payer, first.reason], ["#Dana_Anthropic", "usr_dana", "starter"]);

  // 1. Dana's key is rejected mid-turn.
  const fell = onAccountFailure(req, "#Dana_Anthropic", { code: "provider.auth_failed" });
  trace.push(`provider.auth_failed on #Dana_Anthropic -> ${fell.action}`);
  assert.equal(fell.action, "use");
  if (fell.action !== "use") return;
  assert.equal(fell.accountRef, "#Team_Anthropic_Key");
  assert.deepEqual(fell.fallback, { kind: "backup_key", to: "#Team_Anthropic_Key" });
  assert.equal(fell.payer, "usr_dana", "usage is still logged against the person who asked");
  assert.equal(fell.unblock?.to, "usr_dana", "Dana hears that her own key broke");
  assert.equal(fell.unblock?.why, "failed");

  // 2. The backup fails too and there is no third account: the turn waits.
  const stuck = onAccountFailure(
    { ...req, accounts: [DANA_KEY, TEAM_KEY], unavailable: ["#Dana_Anthropic"] },
    "#Team_Anthropic_Key",
    { code: "provider.rate_limited" },
  );
  trace.push(`provider.rate_limited on #Team_Anthropic_Key -> ${stuck.action}`);
  assert.equal(stuck.action, "wait");
  if (stuck.action !== "wait") return;
  assert.equal(stuck.unblock.kind, "unblock");
  assert.equal(stuck.unblock.to, "usr_dana", "the card lands in the starter's Needs you");
  assert.ok(stuck.unblock.next.length > 0);
  assert.deepEqual(
    stuck.tried.map((t) => [t.ref, t.used]),
    [
      ["#Dana_Anthropic", false],
      ["#Team_Anthropic_Key", false],
    ],
  );

  assert.deepEqual(trace, [
    "resolve -> #Dana_Anthropic (starter)",
    "provider.auth_failed on #Dana_Anthropic -> use",
    "provider.rate_limited on #Team_Anthropic_Key -> wait",
  ]);
});

test("a third account keeps the turn alive after the backup also fails", () => {
  const req = base({ backupRefs: ["#Team_Anthropic_Key", "#Team_Backup_Key"] });
  const second = onAccountFailure({ ...req, unavailable: ["#Dana_Anthropic"] }, "#Team_Anthropic_Key", {
    code: "provider.rate_limited",
  });
  assert.equal(second.action === "use" && second.accountRef, "#Team_Backup_Key");
});

test("errors that every account would hit the same way are surfaced, not retried on another key", () => {
  for (const code of [
    "provider.context_too_long",
    "provider.content_filtered",
    "provider.bad_response",
    "validation.bad_input",
    "permission.provider_label",
  ]) {
    assert.deepEqual(onAccountFailure(base(), "#Dana_Anthropic", { code }), { action: "surface", code });
  }
});

test("a wake-up that finds the starter's subscription expired posts an Unblock and falls back to the backup key", () => {
  const sub = row({
    ref: "sub_dana_claude",
    kind: "subscription",
    driver: "claude_code",
    mine: true,
    ownerId: "usr_dana",
    status: "expired",
    spaceMayUse: true,
  });
  const r = resolveAccount(base({ trigger: "wake", accounts: [sub, TEAM_KEY] }));
  assert.deepEqual([r.accountRef, r.reason, r.allowed], ["#Team_Anthropic_Key", "backup_key", true]);
  assert.equal(r.unblock?.to, "usr_dana");
  assert.equal(r.unblock?.why, "expired");
  assert.equal(r.unblock?.ref, "sub_dana_claude");
  assert.deepEqual(
    r.unblock?.next.map((n) => n.kind),
    ["reconnect", "use_backup_key"],
  );
});

test("a task uses the step key, then its backup, else it waits in the owner's Needs you", () => {
  const task = base({ trigger: "task", stepKey: "#Team_Anthropic_Key", backupRefs: ["#Team_Backup_Key"] });
  assert.deepEqual([resolveAccount(task).accountRef, resolveAccount(task).reason], ["#Team_Anthropic_Key", "step_key"]);
  const failed = onAccountFailure(task, "#Team_Anthropic_Key", { code: "provider.auth_failed" });
  assert.equal(failed.action === "use" && failed.accountRef, "#Team_Backup_Key");
  assert.equal(resolveAccount({ ...task, unavailable: ["#Team_Anthropic_Key", "#Team_Backup_Key"] }).reason, "none");
  const none = resolveAccount(base({ trigger: "task", backupRefs: [], accounts: [] }));
  assert.equal(none.accountRef, null);
  assert.equal(none.allowed, false);
  assert.equal(none.unblock?.why, "no_account");
  assert.equal(none.unblock?.to, "usr_dana");
});

test("the agent's ordered fallback list is walked in order, then the Space backups, then Needs you", () => {
  const A = row({ ref: "#Fallback_A" }),
    B = row({ ref: "#Fallback_B" }),
    C = row({ ref: "#Fallback_C" });
  const req = base({
    agent: {
      accountPolicy: "key",
      accountKey: "#Team_Anthropic_Key",
      accountFallback: ["#Fallback_A", "#Fallback_B", "#Fallback_C"],
    },
    backupRefs: ["#Team_Backup_Key"],
    accounts: [DANA_KEY, TEAM_KEY, A, B, C, BACKUP2],
  });
  const order = ["#Team_Anthropic_Key", "#Fallback_A", "#Fallback_B", "#Fallback_C", "#Team_Backup_Key"];
  const failed: string[] = [];
  for (let i = 0; i < order.length; i++) {
    const r = resolveAccount({ ...req, unavailable: failed });
    assert.equal(r.accountRef, order[i], `attempt ${i + 1}`);
    assert.equal(r.reason, i === 0 ? "starter" : "backup_key");
    failed.push(order[i]!);
    const next = onAccountFailure({ ...req, unavailable: failed.slice(0, -1) }, order[i]!, {
      code: "provider.rate_limited",
    });
    if (i < order.length - 1)
      assert.equal(next.action === "use" ? next.accountRef : null, order[i + 1], "the fallback walks the same order");
    else assert.equal(next.action, "wait", "nothing left: Needs you");
  }
  // an asker-policy agent: the asker's own account first, then the agent's list
  const own = resolveAccount({
    ...req,
    agent: { accountPolicy: "asker", provider: "anthropic", accountFallback: ["#Fallback_B"] },
    unavailable: ["#Dana_Anthropic"],
  });
  assert.equal(own.accountRef, "#Fallback_B");
  // a task with no step key honours the agent's pin (owner ruling 9: agents can pin a Space account), then the Space backups; never the agent's chat fallback list
  assert.equal(resolveAccount({ ...req, trigger: "task", unavailable: [] }).accountRef, "#Team_Anthropic_Key");
  assert.equal(
    resolveAccount({ ...req, trigger: "task", unavailable: ["#Team_Anthropic_Key"] }).accountRef,
    "#Team_Backup_Key",
  );
});

// ---- a person's own paid key on an agent's list: whoever manages the agent wrote that list, so the person is asked before it pays

/** Dana's plan ran out in a chat with an agent that has this list: which key answers, and which one Dana was asked about. */
async function afterThePlan(agentList: string[], danaNamed: string[], policy: "asker" | "key" = "asker") {
  const plan = row({
    ref: "#Dana_Plan",
    kind: "subscription",
    driver: "claude_code",
    mine: true,
    ownerId: "usr_dana",
    spaceMayUse: true,
  });
  const accounts = [plan, DANA_KEY, TEAM_KEY];
  const asked: string[] = [];
  const sw = createLimitSwitch({
    call: async () => ({ agent: {} }),
    now: () => 0,
    accountFor: async (q) => {
      const agent = {
        accountPolicy: policy,
        provider: "anthropic",
        accountFallback: agentList,
        ...(policy === "key" ? { accountKey: "#Dana_Plan" } : {}),
      };
      const r = resolveAccount(base({ accounts, agent, backupRefs: danaNamed, unavailable: q.unavailable ?? [] }));
      const a = accounts.find((x) => x.ref === r.accountRef);
      if (!a || !r.payer) return null;
      return { ref: a.ref, driver: a.driver, provider: a.provider, kind: a.kind, payer: r.payer, reason: r.reason };
    },
    askToPay: async (_q, to) => {
      asked.push(to.ref);
    },
  });
  const q: AccountQuery = { threadId: "thr_1", agentId: "agt_1", askerId: "usr_dana", unavailable: ["#Dana_Plan"] };
  try {
    return { paid: (await sw.next(q))?.ref ?? null, asked };
  } catch (e) {
    assert.equal((e as { code?: string }).code, "paid_fallback");
    return { paid: null, asked };
  }
}

test("a person's own paid key that somebody else put on an agent's list asks that person first", async () => {
  assert.deepEqual(await afterThePlan(["#Dana_Anthropic"], []), { paid: null, asked: ["#Dana_Anthropic"] });
  assert.deepEqual(
    await afterThePlan(["#Dana_Anthropic"], [], "key"),
    { paid: null, asked: ["#Dana_Anthropic"] },
    "also for an agent that keeps to one account and then walks its list",
  );
});

test("a key the person named as their own backup, and a company key on the agent's list, pay without asking", async () => {
  assert.deepEqual(await afterThePlan(["#Dana_Anthropic"], ["#Dana_Anthropic"]), {
    paid: "#Dana_Anthropic",
    asked: [],
  });
  assert.deepEqual(await afterThePlan(["#Team_Anthropic_Key"], [], "key"), { paid: "#Team_Anthropic_Key", asked: [] });
});

test("no other account serves the picked model: the failure stays the answer, and a resting account is tried again", async () => {
  const plan = { ref: "#Dana_Plan", driver: "claude_code", provider: "anthropic", kind: "subscription" as const, payer: "usr_dana", reason: "starter" as const };
  const other = { ...plan, ref: "#Other" };
  let second = true;
  const sw = createLimitSwitch({
    call: async () => ({ agent: {} }),
    now: () => 0,
    accountFor: async (q) => {
      const gone = q.unavailable ?? [];
      if (!gone.includes("#Dana_Plan")) return plan;
      if (second) return other;
      throw Object.assign(new Error("Claude Sonnet 5.5 cannot run here"), { code: "engine.model_unavailable" });
    },
  });
  const q: AccountQuery = { threadId: "thr_1", agentId: "agt_1", askerId: "usr_dana" };
  assert.equal((await sw.next({ ...q, unavailable: ["#Dana_Plan"] }))?.ref, "#Other", "the plan ran out and rests");
  second = false;
  assert.equal(await sw.next({ ...q, unavailable: ["#Dana_Plan"] }), null, "nothing to move to: the turn keeps the error it had");
  assert.equal((await sw.resolve(q))?.ref, "#Dana_Plan", "only the resting account serves it, so it is tried again");
});

test("no account at all serves the picked model: the turn still says so", async () => {
  const sw = createLimitSwitch({
    call: async () => ({ agent: {} }),
    accountFor: async () => {
      throw Object.assign(new Error("cannot run here"), { code: "engine.model_unavailable" });
    },
  });
  await assert.rejects(sw.resolve({ threadId: "thr_1", agentId: "agt_1", askerId: "usr_dana" }), { code: "engine.model_unavailable" });
});
