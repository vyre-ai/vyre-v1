// Settings never says a thing happened, or is true, before the product says so.
import { refused } from "./refused.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";
import { accountsFromProviders } from "./overlay.ts";
import { DataError } from "../provider/types.ts";

const PROVIDERS = { providers: [{ id: "p1", providerKey: "openai", name: "OpenAI", connection: "api_key", via: "key", scope: "shared", agentsUsing: [], usage: { costCents: 0, tokens: 0, periodStart: Date.UTC(2026, 11, 1) }, state: "ok" }] };
const CHECKPOINT = { steps: 200, off: false };

async function open(view: string, start: string[], answers: Record<string, unknown>, refuse?: DataError) {
  const el = fakeEl();
  const k = fakeCtx(answers, { view, start: ["still", ...start] });
  if (refuse) k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); throw refuse; };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, ...k };
}
const NO = new DataError("Your role does not allow that.", "permission.role_lacks_permission");

async function removeAccount(refuse?: DataError) {
  const o = await open("settings", ["page=ai"], { "settings.providers": PROVIDERS }, refuse);
  press(o.el, "acc");
  press(o.el, "airm");
  press(o.el, "airmgo");
  await flush();
  return { ...o, text: words(o.el) };
}

test("a refused removal keeps the AI account and says it was not removed", async () => {
  const { text, actions } = await removeAccount(new DataError("That was not found.", "validation.not_found"));
  assert.ok(text.includes("OpenAI"), text);
  assert.ok(!/Removed OpenAI|No AI accounts/.test(text), text);
  assert.ok(text.includes("OpenAI was not removed."), text);
  assert.deepEqual(actions.filter((a) => !["page", "crumbs"].includes((a as { type: string }).type)), []);
});

test("an accepted removal takes the account off the page", async () => {
  const { text } = await removeAccount();
  assert.ok(text.includes("Removed OpenAI."), text);
  assert.ok(text.includes("No AI accounts connected yet."), text);
});

test("a refused change of the long task stop puts the old value back and says why", async () => {
  const o = await open("settings", ["page=ai"], { "settings.checkpoint": CHECKPOINT }, NO);
  press(o.el, "aimore");
  press(o.el, "menu");
  press(o.el, "never");
  await flush();
  const text = words(o.el);
  assert.ok(text.includes("Long tasks stop and ask you after 200 steps"), text);
  assert.ok(text.includes("Your role does not allow that."), text);
});

test("Away set elsewhere shows as Away, and pressing it comes back", async () => {
  const away = { away: true, since: Date.UTC(2026, 11, 17, 3, 36) };
  const o = await open("settings", ["page=notifications"], { "settings.away": away });
  assert.ok(words(o.el).includes("Now: Away since"), words(o.el));
  press(o.el, "naway");
  assert.equal(o.acts[0]!.a, "settings.away-clear");
  assert.ok(words(o.el).includes("Now: Here"), words(o.el));
});

test("an AI account does not show a signed-in day nobody recorded", async () => {
  const o = await open("settings", ["page=ai"], { "settings.providers": PROVIDERS });
  press(o.el, "acc");
  assert.ok(words(o.el).includes("OpenAI"));
  assert.ok(!words(o.el).includes("Signed in"), words(o.el));
});

test("the company's agents are listed, and not said to be none when they cannot be read", async () => {
  const two = { principals: [{ id: "a1", kind: "agent", name: "Assistant of Lee", status: "active", roles: [] }] };
  const o = await open("settings", ["page=members"], { "settings.agents": two });
  assert.ok(words(o.el).includes("Assistant of Lee"), words(o.el));
  const unread = await open("settings", ["page=members"], {});
  assert.ok(words(unread.el).includes("Agents could not be loaded."), words(unread.el));
  assert.ok(!words(unread.el).includes("No agents"), words(unread.el));
});

test("what could not be loaded is not said to be empty", async () => {
  assert.equal(accountsFromProviders(null), null);
  const usage = await open("usage", [], {});
  assert.ok(words(usage.el).includes("could not be loaded"), words(usage.el));
  assert.ok(!words(usage.el).includes("nothing was spent"));
  const ai = await open("ai", [], {});
  assert.ok(words(ai.el).includes("could not be loaded"), words(ai.el));
  assert.ok(!words(ai.el).includes("No accounts"));
  const home = await open("settings", [], {});
  assert.ok(!words(home.el).includes("None connected yet"), words(home.el));
});

test("a press refused for a missing license says so in the server's words, not that the role forbids it", () => {
  const sentence = "Enter a license code to do this.";
  assert.equal(refused("That was not changed.", { code: "permission.license_required", sentence }), `That was not changed. ${sentence}`);
  assert.equal(refused("That was not changed.", { code: "permission.denied" }), "That was not changed. Your role does not allow that.");
});
