// Who a key is for, on Settings and on AI accounts: asked in a company of whoever may give one to everyone, and the switch on a saved key.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, click, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";
import { makeSettingsLoad } from "./sample.ts";
import { makeSysLoad } from "./sys-sample.ts";
import type { Queries } from "./queries.ts";

const MAY: Queries["settings.may-share"]["out"] = { mayShare: true, spaceKeyId: "" };
const account = (over: Record<string, unknown> = {}) => ({ id: "prv_7", providerKey: "openai", name: "OpenAI", connection: "api_key", via: "Key, yours", scope: "mine", agentsUsing: [], usage: { tokens: 1, costCents: 250, periodStart: Date.UTC(2026, 11, 1) }, state: "ok", ...over });
const KEY = "sk-test-SECRET0123456789abcdefghij";

async function open(over: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.load": makeSettingsLoad(), "sys.load": makeSysLoad(), "session.space": { kind: "team" }, "settings.may-share": MAY, "settings.providers": { providers: [account()] }, ...over }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, acts: k.acts };
}
// "OpenAI" is also the name of other things on the page, so the provider is picked by what its button does
const pick = (el: ReturnType<typeof fakeEl>) => click(el, pressables(el).find((b) => b.dataset.a === "aiprov" && b.dataset.v === "OpenAI")!);
const added = (acts: { a: string }[]) => acts.filter((a) => a.a.startsWith("settings.ai-key")).map((a) => a.a);

test("a key is not saved until the person says who it is for, and goes where they said", async () => {
  for (const [choice, sent] of [["Everyone in the company", "settings.ai-key-everyone"], ["Only me", "settings.ai-key"]] as const) {
    const { el, acts } = await open();
    press(el, "aiadd");
    pick(el);
    type(el, "aikey", KEY);
    press(el, "Add");
    await flush();
    assert.deepEqual(added(acts), []);
    press(el, choice);
    press(el, "Add");
    await flush();
    assert.deepEqual(added(acts), [sent]);
    assert.ok(!el.innerHTML.includes("SECRET"));
  }
});

test("when it could not be checked who the key may be for, no key is saved", async () => {
  const { el, acts } = await open({ "settings.may-share": () => { throw new Error("no"); } });
  press(el, "aiadd");
  pick(el);
  type(el, "aikey", KEY);
  press(el, "Add");
  await flush();
  assert.deepEqual(added(acts), []);
  assert.ok(words(el).includes("Could not check who this key can be for."));
});

test("a saved key has a switch that gives it to everyone", async () => {
  const { el, acts } = await open();
  press(el, "acc");
  assert.match(el.innerHTML, /Everyone in the company can use this key/);
  press(el, "aishare");
  await flush();
  const call = acts.find((a) => a.a === "settings.share-account") as { input: unknown };
  assert.deepEqual(call.input, { providerId: "prv_7", allow: true });
});

test("somebody else's shared key that stays shared says so", async () => {
  const { el } = await open({ "settings.providers": { providers: [account({ scope: "shared" })] } });
  press(el, "acc");
  assert.match(el.innerHTML, /Everyone in the company can use this key/);
  press(el, "aishare");
  await flush();
  assert.ok(words(el).includes("Only the person whose key it is can take it back."));
});

test("a member is not offered the choice or the switch", async () => {
  const { el } = await open({ "settings.may-share": { mayShare: false, spaceKeyId: "" } });
  press(el, "aiadd");
  pick(el);
  assert.ok(!el.innerHTML.includes("Everyone in the company"));
});
