// The one-time step for the agents of today: each keeps the shared keys it works with, by name, and gets no key it could not use before.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { keysGiven, oldAgentKeyEvents } from "../src/daemon/agent-keys.ts";

function space() {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE agents_agent (id TEXT, ownerId TEXT, config TEXT, deletedAt INTEGER);
    CREATE TABLE vault_meta (id TEXT, handle TEXT, owner TEXT, scope TEXT, kind TEXT, deleted_at INTEGER);
    CREATE TABLE vault_history (itemId TEXT, actor TEXT, action TEXT, field TEXT, detail TEXT);`);
  // the connected apps are in a store of their own, as on a server
  const store = new DatabaseSync(":memory:");
  store.exec("CREATE TABLE cn_connections (secrets TEXT)");
  const put = (sql: string, ...a: (string | number | null)[]): void => void raw.prepare(sql).run(...a);
  const db = { run: (s: string, ...a: string[]) => raw.prepare(s).run(...a), all: (s: string, ...a: string[]) => raw.prepare(s).all(...a) } as never;
  return {
    db,
    apps: { all: (q: string, ...a: string[]) => store.prepare(q).all(...a) } as never,
    agent: (id: string, vaultKeys: string[] = [], gone: number | null = null) =>
      put("INSERT INTO agents_agent VALUES (?, 'usr_olivia', ?, ?)", id, JSON.stringify({ vaultKeys }), gone),
    key: (id: string, handle: string, o: { scope?: string; kind?: string; gone?: number } = {}) =>
      put("INSERT INTO vault_meta VALUES (?, ?, 'usr_olivia', ?, ?, ?)", id, handle, o.scope ?? "shared", o.kind ?? "api_key", o.gone ?? null),
    used: (key: string, who: string, o: { field?: string; detail?: string; action?: string; kind?: string } = {}) =>
      put("INSERT INTO vault_history VALUES (?, ?, ?, ?, ?)", key, JSON.stringify({ kind: o.kind ?? "agent", id: who }), o.action ?? "used", o.field ?? null, o.detail ?? null),
    app: (handle: string) => void store.prepare("INSERT INTO cn_connections VALUES (?)").run(JSON.stringify({ api_key: handle })),
  };
}
const given = (s: ReturnType<typeof space>, may: (a: string, k: string) => boolean = () => true): string[] =>
  oldAgentKeyEvents(s.db, s.apps, may).map((e) => `${String(e.payload["subject_id"])} ${String(e.payload["resource_id"])} ${String(e.payload["level"])}`);

test("an agent keeps the shared key it used and the one its settings name, and no other", () => {
  const s = space();
  s.agent("agt_mira", ["#Stripe"]);
  s.agent("agt_kit");
  s.key("vit_stripe", "Stripe");
  s.key("vit_ghl", "GHL");
  s.key("vit_other", "Other");
  s.used("vit_ghl", "agt_mira");
  s.used("vit_ghl", "agt_mira", { detail: "send the report" });
  s.used("vit_other", "usr_olivia", { kind: "person" });
  s.used("vit_other", "agt_kit", { action: "edited" });
  assert.deepEqual(given(s), ["agt_mira vit_ghl use", "agt_mira vit_stripe use"]);
  assert.deepEqual(oldAgentKeyEvents(s.db, s.apps, () => true), oldAgentKeyEvents(s.db, s.apps, () => true));
});

test("a key the server opened for the agent is no reason to give it", () => {
  const s = space();
  s.agent("agt_mira");
  s.key("vit_ai", "Team_AI");
  s.key("vit_crm", "CRM");
  s.app("#CRM.api_key");
  s.used("vit_ai", "agt_mira", { detail: "engine account" });
  s.used("vit_ai", "agt_mira", { detail: "Space AI key, a turn for usr_olivia" });
  s.used("vit_crm", "agt_mira", { field: "api_key" });
  assert.deepEqual(given(s), []);
  s.used("vit_crm", "agt_mira", { detail: "a call of its own" });
  assert.deepEqual(given(s), ["agt_mira vit_crm use"]);
});

test("nobody gains a key: not one taken away, private, deleted or a sign-in, and not a deleted agent", () => {
  const s = space();
  s.agent("agt_mira");
  s.agent("agt_gone", [], 5);
  s.key("vit_taken", "Taken");
  s.key("vit_mine", "Mine", { scope: "mine" });
  s.key("vit_old", "Old", { gone: 5 });
  s.key("vit_sub", "Claude", { kind: "ai_subscription" });
  for (const k of ["vit_taken", "vit_mine", "vit_old", "vit_sub"]) for (const a of ["agt_mira", "agt_gone"]) s.used(k, a);
  assert.deepEqual(given(s, (_a, k) => k !== "vit_taken"), []);
  assert.deepEqual(given(s), ["agt_mira vit_taken use"]);
});

test("the names an agent is told are the shared keys it may use now", () => {
  const s = space();
  s.key("vit_b", "Beta");
  s.key("vit_a", "Alpha");
  s.key("vit_m", "Mine", { scope: "mine" });
  assert.deepEqual(keysGiven(s.db, (k) => k !== "vit_b"), ["Alpha"]);
});
