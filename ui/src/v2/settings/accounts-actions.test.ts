// Settings, AI accounts: repair, rename and remove an account; a refused key; a member who may not touch the company key; and the address that opens one account.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, manualClock, press, pressables, type, words } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";

const USAGE = { tokens: 0, costCents: 250, periodStart: Date.UTC(2026, 11, 1) };
const KEY = "sk-test-SECRET0123456789abcdefghij";
const AGENTS = { principals: [
  { id: "agt_1", kind: "agent", name: "Mira", status: "active", roles: [] },
  { id: "agt_2", kind: "agent", name: "Otto", status: "active", roles: [] },
] };
const account = (over: Record<string, unknown> = {}) => ({
  id: "prv_7", providerKey: "openai", name: "OpenAI", itemId: "vlt_7", connection: "api_key", via: "Key, yours", scope: "mine",
  agentsUsing: [], usage: USAGE, state: "ok", ...over,
});
const COMPANY = account({ id: "prv_co", itemId: "vlt_co", providerKey: "anthropic", name: "Anthropic", scope: "shared", spaceKey: true, agentsUsing: ["agt_1"] });
const SUBS = account({ id: "prv_1", itemId: "vlt_1", providerKey: "claude-code", name: "Anthropic", itemName: "Dana Claude Max", connection: "subscription", via: "Subscription, yours", state: "needs_sign_in" });

async function open(providers: unknown, answers: Record<string, unknown> = {}, extraCtx: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": providers,
    "settings.agents": AGENTS,
    "session.space": { kind: "team" },
    "settings.may-share": { mayShare: true, spaceKeyId: "" },
    ...answers,
  }, { view: "settings", start: ["still", "page=ai"], ...extraCtx });
  const surface = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, surface, ...k };
}
const detailOf = (el: ReturnType<typeof fakeEl>): string => el.innerHTML.split('class="vs-d"')[1] ?? "";
const detailActs = (el: ReturnType<typeof fakeEl>): string[] => [...detailOf(el).matchAll(/data-a="([^"]+)"/g)].map((m) => m[1]!);
const calls = (acts: { a: string }[], name: string) => acts.filter((a) => a.a === name);
const two = () => flush().then(() => flush());

test("an open key account offers Replace the key first, then Rename and Remove", async () => {
  const { el } = await open({ providers: [account()] });
  press(el, "acc");
  const detail = detailActs(el);
  assert.equal(detail[0], "aireplace", detail.join(","));
  assert.ok(detail.indexOf("airename") > 0, detail.join(","));
  assert.ok(detail.indexOf("airm") > detail.indexOf("airename"), detail.join(","));
  assert.ok(words(el).includes("Replace the key"), words(el));
});

test("a failing key says so on its line in words, and a failing plan says it is not answering", async () => {
  const keyFail = await open({ providers: [account({ state: "failing" })] });
  assert.ok(words(keyFail.el).includes("The key was refused."), words(keyFail.el));
  const subFail = await open({ providers: [account({ id: "prv_1", itemId: "vlt_1", providerKey: "claude-code", name: "Anthropic", connection: "subscription", via: "Subscription, yours", state: "failing" })] });
  assert.ok(words(subFail.el).includes("Not answering"), words(subFail.el));
});

test("a subscription account offers Sign in again first, starts the sign-in and finishes through its check", async () => {
  const clock = manualClock();
  let done = false;
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": () => ({ providers: [SUBS] }),
    "sys.sign-in.check": () => (done ? { state: "done" } : { state: "waiting" }),
  }, { view: "settings", start: ["still", "page=ai"], clock });
  k.ctx.data.act = async (a, input) => {
    k.acts.push({ a, input });
    if (a === "sys.sign-in") return { flowId: "f1", url: "https://example.test/signin", userCode: "AB-12", needsCode: false };
    return undefined;
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  assert.equal(detailActs(el)[0], "aiagain", detailActs(el).join(","));
  const start = clock.now();
  press(el, "aiagain");
  await flush();
  assert.deepEqual(k.acts[0], { a: "sys.sign-in", input: { provider: "claude-code", idempotencyKey: "again-prv_1-" + start } });
  assert.ok(words(el).includes("Open the sign-in"), words(el));
  assert.ok(el.innerHTML.includes("https://example.test/signin"), el.innerHTML);
  assert.ok(el.innerHTML.includes("AB-12"), el.innerHTML);
  done = true;
  clock.advance(3000);
  await two();
  assert.ok(words(el).includes("Signed in to Dana Claude Max again."), words(el));
});

test("a sign-in that needs a code sends it with the existing check", async () => {
  const el = fakeEl();
  const checks: unknown[] = [];
  const k = fakeCtx({
    "settings.providers": () => ({ providers: [SUBS] }),
    "sys.sign-in.check": (input: unknown) => { checks.push(input); return input && (input as { code?: string }).code === "123456" ? { state: "done" } : { state: "waiting" }; },
  }, { view: "settings", start: ["still", "page=ai"] });
  k.ctx.data.act = async (a, input) => {
    k.acts.push({ a, input });
    if (a === "sys.sign-in") return { flowId: "f1", url: "https://example.test/signin", userCode: "", needsCode: true };
    return undefined;
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "aiagain");
  await flush();
  type(el, "signcode", "123456");
  press(el, "aisigncode");
  await two();
  assert.deepEqual(checks.at(-1), { flowId: "f1", code: "123456" });
  assert.ok(words(el).includes("Signed in to Dana Claude Max again."), words(el));
});

test("renaming an account changes the Vault item name and shows the name the product answers", async () => {
  let name = "OpenAI";
  const el = fakeEl();
  const k = fakeCtx({ "settings.providers": () => ({ providers: [account({ name })] }), "settings.agents": AGENTS }, { view: "settings", start: ["still", "page=ai"] });
  k.ctx.data.act = async (a, input) => {
    k.acts.push({ a, input });
    if (a === "settings.rename-account") name = String((input as { name?: string }).name ?? "");
    return undefined;
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "airename");
  type(el, "ainame", "Team OpenAI");
  press(el, "airenamego");
  await two();
  assert.deepEqual(calls(k.acts, "settings.rename-account")[0]!.input, { providerId: "prv_7", itemId: "vlt_7", name: "Team OpenAI" });
  assert.ok(words(el).includes("Renamed OpenAI to Team OpenAI."), words(el));
  assert.ok(words(el).includes("Team OpenAI key"), words(el));
});

test("a refused rename keeps the old name and says why in the product's words", async () => {
  const el = fakeEl();
  const k = fakeCtx({ "settings.providers": { providers: [account()] } }, { view: "settings", start: ["still", "page=ai"] });
  k.ctx.data.act = async (a, input) => {
    k.acts.push({ a, input });
    throw new DataError("Your role does not allow that.", "permission.role_lacks_permission");
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "airename");
  type(el, "ainame", "Someone else's name");
  press(el, "airenamego");
  await two();
  const text = words(el);
  assert.ok(text.includes("OpenAI was not renamed."), text);
  assert.ok(text.includes("Your role does not allow that."), text);
  assert.ok(!text.includes("Renamed OpenAI"), text);
});

test("replacing a key writes it once to the Vault item and checks it with the existing provider check", async () => {
  let state = "failing";
  const checks: unknown[] = [];
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": () => ({ providers: [account({ state })] }),
    "settings.test-account": (input: unknown) => { checks.push(input); state = "ok"; return { ok: true, models: ["gpt-5"] }; },
  }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewkey", KEY);
  press(el, "aireplacego");
  await two();
  assert.deepEqual(calls(k.acts, "settings.replace-account-key")[0]!.input, { providerId: "prv_7", itemId: "vlt_7", key: KEY });
  assert.deepEqual(checks, [{ providerId: "prv_7" }]);
  assert.ok(words(el).includes("Replaced the key of OpenAI."), words(el));
  assert.ok(words(el).includes("$2.50 this month"), words(el));
  assert.ok(!el.innerHTML.includes("SECRET"), "the key is not echoed");
});

test("a key the provider refuses says so and the account stays failing", async () => {
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": () => ({ providers: [account({ state: "failing" })] }),
    "settings.test-account": () => ({ ok: false, detail: "The provider did not accept this key." }),
  }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewkey", KEY);
  press(el, "aireplacego");
  await two();
  const text = words(el);
  assert.ok(text.includes("The key of OpenAI was refused."), text);
  assert.ok(text.includes("The key was refused."), text);
  assert.ok(!text.includes("Replaced the key of OpenAI."), text);
  assert.ok(!el.innerHTML.includes("SECRET"), "the key is not echoed");
});

test("a replace the server refuses says the key was not replaced and why", async () => {
  const el = fakeEl();
  const k = fakeCtx({ "settings.providers": { providers: [account({ state: "failing" })] } }, { view: "settings", start: ["still", "page=ai"] });
  k.ctx.data.act = async (a, input) => {
    k.acts.push({ a, input });
    throw new DataError("Your role does not allow that.", "permission.role_lacks_permission");
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  press(el, "aireplace");
  type(el, "ainewkey", KEY);
  press(el, "aireplacego");
  await two();
  const text = words(el);
  assert.ok(text.includes("The key of OpenAI was not replaced."), text);
  assert.ok(text.includes("Your role does not allow that."), text);
});

test("removing an account asks once and says which agents and chats use it", async () => {
  const used = account({ agentsUsing: ["agt_1", "agt_2"], usage: { tokens: 42, costCents: 250, periodStart: USAGE.periodStart } });
  const { el, acts } = await open({ providers: [used] });
  press(el, "acc");
  press(el, "airm");
  const text = words(el);
  assert.ok(text.includes("Used by Mira and Otto."), text);
  assert.ok(text.includes("Used in chats."), text);
  assert.ok(text.includes("Vyre cannot list the chats that use it yet."), text);
  assert.ok(text.includes("Remove it?"), text);
  press(el, "aiconfx");
  assert.ok(!words(el).includes("Remove it?"), words(el));
  assert.equal(calls(acts, "settings.remove-account").length, 0);
  press(el, "airm");
  press(el, "airmgo");
  await flush();
  assert.deepEqual(calls(acts, "settings.remove-account")[0]!.input, { providerId: "prv_7" });
  assert.ok(words(el).includes("Removed OpenAI."), words(el));
});

test("an account nothing uses says so before removal, and says chats cannot be listed", async () => {
  const { el } = await open({ providers: [account()] });
  press(el, "acc");
  press(el, "airm");
  const text = words(el);
  assert.ok(text.includes("No agent uses it."), text);
  assert.ok(text.includes("Vyre cannot list the chats that use it yet."), text);
  assert.ok(!text.includes("Nothing uses it yet."), text);
});

test("an account used in chats says so even when its agents are unknown, never that nothing uses it", async () => {
  const used = account({ usage: { tokens: 5, costCents: 0, periodStart: USAGE.periodStart } });
  const { el } = await open({ providers: [used] });
  press(el, "acc");
  press(el, "airm");
  const text = words(el);
  assert.ok(text.includes("Used in chats."), text);
  assert.ok(text.includes("Vyre cannot list the chats that use it yet."), text);
  assert.ok(!text.includes("No agent uses it."), text);
  assert.ok(!text.includes("Nothing uses it yet."), text);
});

test("removing an account names the chats that use it from providers.list chatsUsing", async () => {
  const used = account({ agentsUsing: ["agt_1"], chatsUsing: ["th_1", "th_2"] });
  const { el } = await open({ providers: [used] }, { "settings.chats": { threads: [{ threadId: "th_1", title: "Fee review" }, { threadId: "th_2", title: "Price watch" }] } });
  press(el, "acc");
  press(el, "airm");
  const text = words(el);
  assert.ok(text.includes("Used by Mira."), text);
  assert.ok(text.includes("Used in chats: Fee review and Price watch."), text);
  assert.ok(!text.includes("cannot list"), text);
});

test("an account with no chats says no chat uses it, and an unlisted chat id still says chats are used", async () => {
  const none = await open({ providers: [account({ chatsUsing: [] })] });
  press(none.el, "acc");
  press(none.el, "airm");
  const text = words(none.el);
  assert.ok(text.includes("No agent or chat uses it."), text);
  assert.ok(!text.includes("cannot list"), text);
  const partial = await open({ providers: [account({ chatsUsing: ["th_1", "th_old"] })] }, { "settings.chats": { threads: [{ threadId: "th_1", title: "Fee review" }] } });
  press(partial.el, "acc");
  press(partial.el, "airm");
  const ptext = words(partial.el);
  assert.ok(ptext.includes("Used in chats, including Fee review."), ptext);
});

test("a member who does not manage the company key reads whom to ask and gets no repair buttons", async () => {
  const el = fakeEl();
  const k = fakeCtx({
    "settings.providers": { providers: [COMPANY] },
    "settings.agents": AGENTS,
    "session.space": { kind: "team" },
    "settings.may-share": { mayShare: false, spaceKeyId: "prv_co" },
  }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "acc");
  const text = words(el);
  assert.ok(text.includes("Ask an owner or admin to change"), text);
  const shown = pressables(el).filter((b) => b.dataset.a !== undefined).map((b) => b.dataset.a);
  for (const a of ["aireplace", "aiagain", "airename", "airm", "aishare"]) assert.ok(!shown.includes(a), `${a} was offered`);
});

test("who manages the company key can repair, rename and remove it", async () => {
  const { el } = await open({ providers: [COMPANY] }, { "settings.may-share": { mayShare: true, spaceKeyId: "prv_co" } });
  press(el, "acc");
  const text = words(el);
  assert.ok(text.includes("Replace the key"), text);
  assert.ok(text.includes("Rename"), text);
  assert.ok(text.includes("Remove"), text);
  assert.ok(!text.includes("Ask an owner or admin"), text);
});

test("a member can still repair, rename and remove their own account", async () => {
  const { el } = await open({ providers: [account()] }, { "settings.may-share": { mayShare: false, spaceKeyId: "" } });
  press(el, "acc");
  const text = words(el);
  assert.ok(text.includes("Replace the key"), text);
  assert.ok(text.includes("Rename"), text);
  assert.ok(text.includes("Remove"), text);
});

test("the address opens AI accounts with the named account open", async () => {
  const two = [account(), account({ id: "prv_8", itemId: "vlt_8", name: "Anthropic", providerKey: "anthropic" })];
  const { el } = await open({ providers: two }, {}, { start: ["still"], id: "prv_8" });
  assert.ok(el.innerHTML.includes('data-panel="ai"'), el.innerHTML);
  const detail = detailOf(el);
  assert.ok(detail.includes('data-id="prv_8"'), detail);
  assert.ok(!detail.includes('data-id="prv_7"'), detail);
});

test("a later update with an account id opens that account in AI accounts", async () => {
  const two = [account(), account({ id: "prv_8", itemId: "vlt_8", name: "Anthropic", providerKey: "anthropic" })];
  const el = fakeEl();
  const k = fakeCtx({ "settings.providers": { providers: two } }, { view: "settings", start: ["still", "page=home"] });
  const surface = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  surface.update({ id: "prv_8" });
  await flush();
  assert.ok(el.innerHTML.includes('data-panel="ai"'), el.innerHTML);
  assert.ok(detailOf(el).includes('data-id="prv_8"'), detailOf(el));
});

test("an unknown account in the address opens AI accounts without opening a row", async () => {
  const { el } = await open({ providers: [account()] }, {}, { start: ["still"], id: "prv_gone" });
  assert.ok(el.innerHTML.includes('data-panel="ai"'), el.innerHTML);
  assert.ok(!words(el).includes("Replace the key"), words(el));
});

test("updating with the plain AI accounts id closes an open account row and keeps the list", async () => {
  const two = [account(), account({ id: "prv_8", itemId: "vlt_8", name: "Anthropic", providerKey: "anthropic" })];
  const el = fakeEl();
  const k = fakeCtx({ "settings.providers": { providers: two } }, { view: "settings", start: ["still", "page=home"] });
  const surface = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  surface.update({ id: "prv_8" });
  await flush();
  assert.ok(words(el).includes("Replace the key"), words(el));
  surface.update({ id: "ai" });
  await flush();
  assert.ok(el.innerHTML.includes('data-panel="ai"'), el.innerHTML);
  assert.ok(!words(el).includes("Replace the key"), words(el));
  assert.ok(words(el).includes("OpenAI"), words(el));
});
