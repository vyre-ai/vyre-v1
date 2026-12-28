// Settings, AI accounts: the company key's checked route, local model addresses, and replace outcomes that match what happened.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const USAGE = { tokens: 0, costCents: 250, periodStart: Date.UTC(2026, 11, 1) };
const KEY = "sk-test-SECRET0123456789abcdefghij";
const account = (over: Record<string, unknown> = {}) => ({
  id: "prv_7", providerKey: "openai", name: "OpenAI", itemId: "vlt_7", connection: "api_key", via: "Key, yours", scope: "mine",
  agentsUsing: [], usage: USAGE, state: "ok", ...over,
});
const COMPANY = account({ id: "prv_co", itemId: "vlt_co", providerKey: "anthropic", name: "Anthropic", scope: "shared", spaceKey: true, agentsUsing: ["agt_1"] });

async function open(providers: unknown, answers: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": providers,
    "settings.agents": { principals: [{ id: "agt_1", kind: "agent", name: "Mira", status: "active", roles: [] }] },
    "session.space": { kind: "team" },
    "settings.may-share": { mayShare: true, spaceKeyId: "" },
    ...answers,
  }, { view: "settings", start: ["still", "page=ai"] });
  const surface = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, surface, ...k };
}
const calls = (acts: { a: string }[], name: string) => acts.filter((a) => a.a === name);
const two = () => flush().then(() => flush());

test("the company key is replaced and removed through the company key capabilities, and a second admin can do both", async () => {
  const { el, acts } = await open({ providers: [COMPANY] }, { "settings.may-share": { mayShare: true, spaceKeyId: "prv_co" } });
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewkey", KEY);
  press(el, "aireplacego");
  await two();
  const set = calls(acts, "settings.replace-space-key");
  assert.equal(set.length, 1, JSON.stringify(acts));
  const input = set[0]!.input as { providerKey: string; key: string; idempotencyKey: string };
  assert.equal(input.providerKey, "anthropic");
  assert.equal(input.key, KEY);
  assert.match(input.idempotencyKey, /^set-/);
  assert.equal(calls(acts, "settings.replace-account-key").length, 0);
  assert.ok(words(el).includes("Replaced the key of Anthropic."), words(el));
  press(el, "airm");
  press(el, "airmgo");
  await flush();
  assert.deepEqual(calls(acts, "settings.remove-space-key")[0]!.input, {});
  assert.equal(calls(acts, "settings.remove-account").length, 0);
  assert.ok(words(el).includes("Removed Anthropic."), words(el));
});

test("a local model is repaired by its address, not by a key; a bad address is refused before it is sent", async () => {
  const LOCAL = account({ id: "prv_l", itemId: "vlt_l", providerKey: "local", name: "Local model", connection: "local_model", via: "Local address", state: "failing" });
  const checks: unknown[] = [];
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": () => ({ providers: [LOCAL] }),
    "settings.test-account": (input: unknown) => { checks.push(input); return { ok: true }; },
  }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  assert.ok(words(el).includes("The address is not answering."), words(el));
  assert.ok(words(el).includes("Local model address"), words(el));
  press(el, "acc");
  assert.ok(words(el).includes("Replace the address"), words(el));
  assert.ok(!words(el).includes("Replace the key"), words(el));
  press(el, "aireplace");
  assert.ok(words(el).includes("New address for Local model"), words(el));
  type(el, "ainewaddr", "models.example.com");
  press(el, "aireplacego");
  await flush();
  assert.equal(calls(k.acts, "settings.replace-account-address").length, 0, "a bad address is not sent");
  assert.ok(words(el).includes("Enter an address that starts with http:// or https://."), words(el));
  type(el, "ainewaddr", "https://models.example.com/v1");
  press(el, "aireplacego");
  await two();
  assert.deepEqual(calls(k.acts, "settings.replace-account-address")[0]!.input, { providerId: "prv_l", itemId: "vlt_l", address: "https://models.example.com/v1" });
  assert.equal(calls(k.acts, "settings.replace-account-key").length, 0);
  assert.deepEqual(checks, [{ providerId: "prv_l" }]);
  assert.ok(words(el).includes("Replaced the address of Local model."), words(el));
});

test("an address the endpoint refuses or cannot reach says so in address words", async () => {
  const LOCAL = account({ id: "prv_l", itemId: "vlt_l", providerKey: "local", name: "Local model", connection: "local_model", via: "Local address", state: "ok" });
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": () => ({ providers: [LOCAL] }),
    "settings.test-account": () => ({ ok: false, detail: "The endpoint did not answer." }),
  }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewaddr", "https://models.example.com/v1");
  press(el, "aireplacego");
  await two();
  assert.ok(words(el).includes("The address of Local model did not answer."), words(el));
});

test("a replaced key saved but not checked says it was saved and could not be checked", async () => {
  const answers: unknown[] = [
    { ok: false, detail: "Couldn't check: The models list did not answer." },
    { ok: false },
    () => { throw new Error("offline"); },
  ];
  for (const answer of answers) {
    const el = fakeEl();
    const k = fakeCtx({
      "settings.providers": { providers: [account({ state: "ok" })] },
      "settings.test-account": answer,
    }, { view: "settings", start: ["still", "page=ai"] });
    mount(el as unknown as HTMLElement, k.ctx);
    await flush();
    press(el, "acc");
    press(el, "aireplace");
    type(el, "ainewkey", KEY);
    press(el, "aireplacego");
    await two();
    const text = words(el);
    assert.ok(text.includes("The key of OpenAI was saved, but it could not be checked."), text);
    assert.ok(!text.includes("Replaced the key of OpenAI."), text);
    assert.ok(!text.includes("The key of OpenAI was refused."), text);
  }
});

test("a replaced address saved but not checked says it was saved and could not be checked", async () => {
  const LOCAL = account({ id: "prv_l", itemId: "vlt_l", providerKey: "local", name: "Local model", connection: "local_model", via: "Local address", state: "ok" });
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": { providers: [LOCAL] },
    "settings.test-account": { ok: false, detail: "Couldn't check: The endpoint did not answer." },
  }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewaddr", "https://models.example.com/v1");
  press(el, "aireplacego");
  await two();
  const text = words(el);
  assert.ok(text.includes("The address of Local model was saved, but it could not be checked."), text);
  assert.ok(!text.includes("Replaced the address of Local model."), text);
});

test("All accounts opens Settings, AI accounts", async () => {
  const { el, opens } = await open({ providers: [account()] });
  press(el, "allacc");
  assert.deepEqual(opens.at(-1), { kind: "settings", id: "ai" });
});


test("a second admin renames the company key through the company key capability", async () => {
  const { el, acts } = await open({ providers: [COMPANY] }, { "settings.may-share": { mayShare: true, spaceKeyId: "prv_co" } });
  press(el, "acc");
  press(el, "airename");
  type(el, "ainame", "Team Claude");
  press(el, "airenamego");
  await two();
  const ren = calls(acts, "settings.rename-space-key");
  assert.equal(ren.length, 1, JSON.stringify(acts));
  assert.deepEqual(ren[0]!.input, { name: "Team Claude" });
  assert.equal(calls(acts, "settings.rename-account").length, 0);
  assert.ok(words(el).includes("Renamed Anthropic to Team Claude."), words(el));
});

test("adding a compatible endpoint uses custom_add, and adding a local model uses no key", async () => {
  const compatible = await open({ providers: [] });
  press(compatible.el, "aiadd");
  press(compatible.el, "A compatible endpoint");
  type(compatible.el, "aiaddr", "https://llm.acme.test/v1");
  type(compatible.el, "aikey", KEY);
  press(compatible.el, "aiaddgo");
  await two();
  const custom = calls(compatible.acts, "settings.ai-custom");
  assert.equal(custom.length, 1, JSON.stringify(compatible.acts));
  assert.deepEqual(custom[0]!.input, { name: "llm.acme.test", address: "https://llm.acme.test/v1", key: KEY, idempotencyKey: (custom[0]!.input as { idempotencyKey: string }).idempotencyKey });
  assert.equal(calls(compatible.acts, "settings.ai-key").length, 0);

  const local = await open({ providers: [] });
  press(local.el, "aiadd");
  press(local.el, "A local model");
  type(local.el, "aiaddr", "http://localhost:11434");
  press(local.el, "aiaddgo");
  await two();
  const addLoc = calls(local.acts, "settings.ai-local");
  assert.equal(addLoc.length, 1, JSON.stringify(local.acts));
  assert.deepEqual(addLoc[0]!.input, { address: "http://localhost:11434", idempotencyKey: (addLoc[0]!.input as { idempotencyKey: string }).idempotencyKey });
});

test("an address refused for a saved key asks for the key again and shows the server sentence", async () => {
  const LOCAL = account({ id: "prv_l", itemId: "vlt_l", providerKey: "custom-x", name: "Gateway", connection: "local_model", via: "Local address", state: "ok" });
  let refusal = true;
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": () => ({ providers: [LOCAL] }),
    "settings.test-account": () => ({ ok: true }),
  }, { view: "settings", start: ["still", "page=ai"] });
  k.ctx.data.act = async (a: string, input?: unknown) => {
    k.acts.push({ a, input });
    if (a === "settings.replace-account-address") {
      const x = input as { key?: string };
      if (refusal && !x.key) {
        const e: Error & { code?: string; sentence?: string } = new Error("refused");
        e.code = "validation.invalid";
        e.sentence = "Enter the key again too: a saved key is never sent to a new address.";
        throw e;
      }
      refusal = false;
    }
    return undefined;
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewaddr", "https://new.example.com/v1");
  press(el, "aireplacego");
  await two();
  const text = words(el);
  assert.ok(text.includes("Enter the key again too: a saved key is never sent to a new address."), text);
  assert.ok(text.includes("Key again"), text);
  type(el, "ainewkey", KEY);
  press(el, "aireplacego");
  await two();
  const sent = calls(k.acts, "settings.replace-account-address").at(-1)!.input as { address: string; key?: string };
  assert.equal(sent.address, "https://new.example.com/v1");
  assert.equal(sent.key, KEY);
  assert.ok(words(el).includes("Replaced the address of Gateway."), words(el));
});
