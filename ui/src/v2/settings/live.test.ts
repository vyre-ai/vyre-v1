// The live maps: which capability answers which name, what the surface is given, and what the maps never let through.
import test from "node:test";
import assert from "node:assert/strict";
import { maps } from "./live.ts";
import { aiFromProviders, applyOverlay, accountsFromProviders, emptySettings, usageFromProviders } from "./overlay.ts";
import { usagePage } from "./usage.ts";
import { sample } from "./sample.ts";

const prov = (over: Record<string, unknown> = {}) => ({
  id: "prv_1", providerKey: "anthropic", name: "Anthropic", itemName: "Dana Claude Max", connection: "subscription", via: "Subscription, yours", scope: "mine",
  agentsUsing: ["agt_1"], usage: { tokens: 10, costCents: 0, periodStart: Date.UTC(2026, 11, 1) }, state: "ok", ...over,
});
const paid = prov({ id: "prv_2", name: "OpenAI", itemName: undefined, connection: "api_key", via: "Key, yours", usage: { tokens: 9, costCents: 1425, periodStart: Date.UTC(2026, 11, 1) } });

test("every map names a capability and every name the surface asks is mapped, sampled or listed as a gap", () => {
  for (const m of [...Object.values(maps.get ?? {}), ...Object.values(maps.act ?? {})]) assert.match(m.cap, /^[a-z_]+(\.[a-z_]+)+$/);
  for (const q of ["settings.load", "sys.load", "usage.week"]) assert.ok(q in sample, q);
});

test("AI accounts come from providers.list; a paid key's cost is real money and a plan has none", () => {
  const ai = aiFromProviders({ providers: [prov(), paid] })!;
  assert.deepEqual(ai.order, ["prv_1", "prv_2"]);
  assert.equal(ai.accts.prv_1!.n, "Dana Claude Max");
  assert.equal(ai.accts.prv_2!.week, "$14.25 this month");
  const u = usageFromProviders({ providers: [prov(), paid] });
  assert.equal(u.total, 14.25);
  assert.deepEqual(u.byTool.map((x) => x.name), ["OpenAI"]);
  assert.deepEqual(u.subscriptions.map((x) => x.name), ["Dana Claude Max"]);
  assert.ok(!/Dana Claude Max[^<]*\$/.test(usagePage(u)), "a plan has no dollars");
  assert.equal(aiFromProviders(null), null);
  assert.equal(Object.keys(accountsFromProviders({ providers: [paid] })!).length, 1);
});

test("people, roles and the long-task rule are laid over the page; an unanswered part stays empty, never invented", () => {
  const base = applyOverlay(emptySettings(), {
    people: { principals: [{ id: "usr_1", kind: "person", name: "Dana Kim", status: "active", roles: ["rol_o"], title: "Partner" }] },
    roles: { roles: [{ id: "rol_o", name: "Owner", holders: 1 }] },
    checkpoint: { steps: 120, off: false },
    projects: { projects: [{ projectId: "prj_1", title: "Price watch" }] },
  });
  assert.deepEqual(base.PEOPLE, [["usr_1", "Dana Kim", "Partner", "Owner"]]);
  assert.equal(base.DEF["lt-space"], "after 120 steps");
  assert.deepEqual(base.LONG_PROJECTS, [["prj_1", "Price watch"]]);
  const none = emptySettings();
  assert.deepEqual(none.PEOPLE, []);
  assert.deepEqual(none.ai.order, []);
  assert.deepEqual(none.BASE_SERVERS, []);
  assert.equal(none.INTEG[0]!.who, "nothing yet");
});

test("a key goes once to providers.add, by the provider its first letters name, and a made key is not echoed", () => {
  const m = maps.act!["sys.key-add"]!;
  assert.equal(m.cap, "providers.add");
  assert.deepEqual(m.input!({ key: "sk-ant-SECRET0123", idempotencyKey: "i1" }), { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-SECRET0123", scope: "mine", idempotencyKey: "i1" });
  assert.equal((m.input!({ key: "nonsense" }) as { providerKey: string }).providerKey, "");
  const custom = maps.act!["settings.ai-custom"]!;
  assert.equal(custom.cap, "providers.custom_add");
  assert.deepEqual(custom.input!({ name: "m.example", address: "https://m.example/v1", key: "k", idempotencyKey: "i2" }), { name: "m.example", baseUrl: "https://m.example/v1", apiKey: "k", scope: "mine", idempotencyKey: "i2" });
  const local = maps.act!["settings.ai-local"]!;
  assert.equal(local.cap, "providers.add");
  assert.deepEqual(local.input!({ address: "http://localhost:11434", idempotencyKey: "i3" }), { providerKey: "local", connection: "local_model", address: "http://localhost:11434", scope: "mine", idempotencyKey: "i3" });
  assert.equal(maps.act!["settings.rename-space-key"]!.cap, "providers.space_key.rename");
  assert.deepEqual(maps.act!["settings.rename-space-key"]!.input!({ name: "Team key" }), { name: "Team key" });
  const addr = maps.act!["settings.replace-account-address"]!.input!({ itemId: "vlt_1", address: "https://m.example/v1", key: "k2" }) as { fieldsSet: unknown[] };
  assert.deepEqual(addr.fieldsSet, [{ key: "address", value: "https://m.example/v1", secret: false }, { key: "api_key", value: "k2", secret: true }]);
});

test("the AI sign-in is the app's own two capabilities, with the provider key its buttons use; the code goes only with the check", () => {
  const start = maps.act!["sys.sign-in"]!;
  assert.equal(start.cap, "providers.subscription_start");
  assert.deepEqual(start.input!({ provider: "claude", idempotencyKey: "n1" }), { providerKey: "claude-code", idempotencyKey: "n1" });
  assert.deepEqual(start.out!({ flowId: "f1", url: "https://x.example", userCode: "AB-12", needsCode: true, token: "SECRET", instruction: "i" }, {}), { flowId: "f1", url: "https://x.example", userCode: "AB-12", needsCode: true });
  const check = maps.get!["sys.sign-in.check"]!;
  assert.equal(check.cap, "providers.subscription_complete");
  assert.deepEqual(check.input!({ flowId: "f1", code: "pasted" }), { flowId: "f1", code: "pasted" });
  assert.deepEqual(check.out!({ waiting: true }, {}), { state: "waiting" });
  assert.deepEqual(check.out!({ provider: { id: "prv_9" } }, {}), { state: "done" });
});

test("Renaming an account, replacing its key and checking it use the capabilities that exist", () => {
  assert.equal(maps.get!["settings.test-account"]!.cap, "providers.test");
  assert.deepEqual(maps.get!["settings.test-account"]!.input!({ providerId: "prv_7" }), { providerId: "prv_7" });
  assert.equal(maps.act!["settings.rename-account"]!.cap, "vault.item.update");
  assert.deepEqual(maps.act!["settings.rename-account"]!.input!({ providerId: "prv_7", itemId: "vlt_7", name: "Team OpenAI" }), { itemId: "vlt_7", name: "Team OpenAI" });
  assert.equal(maps.act!["settings.replace-account-key"]!.cap, "vault.item.update");
  assert.deepEqual(maps.act!["settings.replace-account-key"]!.input!({ providerId: "prv_7", itemId: "vlt_7", key: "sk-x" }), { itemId: "vlt_7", fieldsSet: [{ key: "api_key", value: "sk-x", secret: true }] });
  assert.equal(maps.act!["settings.replace-account-address"]!.cap, "vault.item.update");
  assert.deepEqual(maps.act!["settings.replace-account-address"]!.input!({ providerId: "prv_7", itemId: "vlt_7", address: "https://models.example.com/v1" }), { itemId: "vlt_7", fieldsSet: [{ key: "address", value: "https://models.example.com/v1", secret: false }] });
  assert.equal(maps.act!["settings.replace-space-key"]!.cap, "providers.space_key.set");
  assert.deepEqual(maps.act!["settings.replace-space-key"]!.input!({ providerKey: "anthropic", key: "sk-x", idempotencyKey: "i3" }), { providerKey: "anthropic", apiKey: "sk-x", idempotencyKey: "i3" });
  assert.equal(maps.act!["settings.remove-space-key"]!.cap, "providers.space_key.remove");
  assert.deepEqual(maps.act!["settings.remove-space-key"]!.input!({ anything: 1 }), {});
});

test("a local model is an address: its row, failing words and repair all say address", () => {
  const local = prov({ id: "prv_l", providerKey: "local", name: "Local model", itemName: undefined, connection: "local_model", via: "Local address", state: "failing", usage: { tokens: 0, costCents: 0, periodStart: Date.UTC(2026, 11, 1) } });
  const ai = aiFromProviders({ providers: [local] })!;
  assert.equal(ai.accts.prv_l!.kind, "Local model address");
  assert.equal(ai.accts.prv_l!.week, "The address is not answering.");
  assert.equal(ai.accts.prv_l!.repair, "address");
  const row = accountsFromProviders({ providers: [local] })!.prv_l!;
  assert.equal(row.kind, "address");
  assert.equal(row.sub, "The address is not answering.");
});

test("Long tasks, removing an account and ending Away use the capabilities that exist", () => {
  assert.equal(maps.act!["settings.checkpoint-set"]!.cap, "engine.checkpoint.set");
  assert.equal(maps.act!["settings.remove-account"]!.cap, "providers.remove");
  assert.deepEqual(maps.act!["settings.remove-account"]!.input!({ providerId: "prv_9" }), { providerId: "prv_9" });
  assert.equal(maps.act!["settings.away-clear"]!.cap, "notifications.away.clear");
  assert.ok(!("settings.set" in (maps.act ?? {})), "a menu word with no capability behind it is a gap, not a guess");
});

test("chatsUsing maps each account chats, absent means unknown, and chats resolve to names", () => {
  const known = aiFromProviders({ providers: [prov({ chatsUsing: ["th_a"] }), prov({ id: "prv_2", chatsUsing: [] }), prov({ id: "prv_3" })] })!;
  assert.deepEqual(known.accts.prv_1!.chats, ["th_a"]);
  assert.deepEqual(known.accts.prv_2!.chats, []);
  assert.equal(known.accts.prv_3!.chats, null);
  const base = applyOverlay(emptySettings(), { chats: { threads: [{ threadId: "th_a", title: "Fee review" }] } });
  assert.deepEqual(base.CHAT_NAMES, { th_a: "Fee review" });
  const m = maps.get!["settings.chats"]!;
  assert.equal(m.cap, "threads.list");
  assert.deepEqual(m.input!({}), { kind: ["chat"], order: "latest", limit: 200 });
});

test("the license in Settings asks the server, and a code or a file goes to it once", () => {
  assert.equal(maps.get["settings.license"]?.cap, "license.status");
  const code = maps.act?.["settings.license-activate"];
  assert.equal(code?.cap, "license.activate");
  assert.deepEqual(code?.input?.({ code: "ABCD-1234", extra: 1 }), { code: "ABCD-1234" });
  const file = maps.act?.["settings.license-install"];
  assert.equal(file?.cap, "license.install");
  assert.deepEqual(file?.input?.({ file: "text" }), { file: "text" });
});
