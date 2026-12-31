// The AI accounts list leads to one account\x27s own page, where its key is changed or it is removed; the same surface then draws that page (the phone changes the view in place).
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

const account = (over: Record<string, unknown> = {}) => ({
  id: "prv_7", providerKey: "openai", name: "OpenAI", itemId: "vlt_7", connection: "api_key", via: "Key, yours", scope: "mine",
  agentsUsing: [], usage: { tokens: 0, costCents: 0, periodStart: Date.UTC(2026, 11, 1) }, state: "failing", ...over,
});
const LIST = { id: "prv_7", n: "OpenAI", kind: "key", pct: 0, right: "$0", sub: "Not answering", runs: [], models: [], signed: "", meter: ["$0 this month"], who: "you" };

async function open(row: Record<string, unknown> = LIST) {
  const el = fakeEl();
  const k = fakeCtx({
    "sys.accounts": { prv_7: row },
    "settings.providers": { providers: [account()] },
    "settings.may-share": { mayShare: false, spaceKeyId: "" },
  }, { view: "ai", start: ["still"] });
  const surface = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "toggle");
  return { el, surface, ...k };
}

for (const [kind, label] of [["key", "Change the key or remove"], ["sub", "Sign in again or remove"], ["address", "Rename or remove"]] as const) {
  test(`an open ${kind} account in the list offers "${label}" and opens that account\x27s own page`, async () => {
    const { el, opens } = await open({ ...LIST, kind });
    assert.ok(words(el).includes(label), words(el));
    press(el, "manage");
    assert.deepEqual(opens, [{ kind: "settings", id: "ai", at: "prv_7" }]);
  });
}

test("the same surface then draws the account\x27s page: replace the key, and remove it after saying what happens", async () => {
  const { el, surface, acts } = await open();
  surface.update({ view: "settings", id: "prv_7" });
  await flush();
  assert.ok(words(el).includes("Replace the key"), words(el));
  press(el, "airm");
  assert.ok(words(el).includes("Remove it? Agents stop using it."), words(el));
  assert.equal(acts.filter((a) => a.a === "settings.remove-account").length, 0);
});
