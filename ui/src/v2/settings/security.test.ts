// What the security review asked for (S1 to S6), on the Settings and AI accounts views.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";
import { makeSettingsLoad } from "./sample.ts";
import { makeSysLoad } from "./sys-sample.ts";
import { cleanDeep, esc } from "./esc.ts";

const answers = () => ({ "settings.load": makeSettingsLoad(), "sys.load": makeSysLoad() });

test("S5: text shows as typed, whatever it looks like; keys are cleaned too", () => {
  assert.equal(esc("&lt;b&gt;"), "&amp;lt;b&amp;gt;");
  assert.equal(esc(cleanDeep("<b>")), "&lt;b&gt;");
  assert.equal(esc(cleanDeep("&lt;b&gt;")), "&amp;lt;b&amp;gt;");
  assert.equal(esc(cleanDeep("alt;b")), "alt;b", "a marker in outside text is dropped, never turned into an entity");
  const k = Object.keys(cleanDeep({ '"><img>': 1 }))[0]!;
  assert.ok(!/[<>"]/.test(esc(k)), esc(k));
  assert.ok(!/[<>"]/.test(k), "no raw mark survives in a key");
});

test("S5: a hostile name and a hostile id draw as words", async () => {
  const evil = makeSettingsLoad();
  evil.ai.accts['"><img src=x onerror=alert(1)>'] = { n: "&lt;b&gt;", kind: "x", own: "Yours", week: "0", signed: "", models: [] };
  evil.ai.order.push('"><img src=x onerror=alert(1)>');
  const el = fakeEl();
  const k = fakeCtx({ ...answers(), "settings.load": evil }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  assert.ok(!/<img\b/.test(el.innerHTML));
  assert.ok(words(el).includes("&lt;b&gt;"), "shown as it was written");
});

test("S1: a key typed in is never written into the markup, before or after a redraw, and is gone once sent", async () => {
  const el = fakeEl();
  const k = fakeCtx(answers(), { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "aiadd");
  press(el, "OpenAI");
  type(el, "aikey", "sk-test-SECRET0123456789abcdefghij");
  press(el, "aiprov", 0);
  assert.ok(!el.innerHTML.includes("SECRET0123456789"), "not drawn back by a redraw");
  type(el, "aikey", "sk-test-SECRET0123456789abcdefghij");
  press(el, "Add");
  await flush();
  assert.ok(!el.innerHTML.includes("SECRET0123456789"));
  const call = k.acts.find((a) => a.a === "settings.ai-key") as { input: { key: string; idempotencyKey: string } };
  assert.equal(call.input.key, "sk-test-SECRET0123456789abcdefghij");
  assert.ok(call.input.idempotencyKey.length > 3);
});

test("S3: with a live answer the account row is the product's, not one made up here; clipboard text is never sample text", async () => {
  const el = fakeEl();
  const real = { providers: [{ id: "prv_7", providerKey: "openai", name: "OpenAI", connection: "api_key", via: "Key, yours", scope: "mine", agentsUsing: [], usage: { tokens: 1, costCents: 250, periodStart: Date.UTC(2026, 11, 1) }, state: "ok" }] };
  const k = fakeCtx({ ...answers(), "settings.providers": () => real }, { view: "settings", start: ["still", "page=ai"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  assert.ok(words(el).includes("OpenAI"));
  assert.ok(!words(el).includes("Claude Work"), "the sample's accounts are not shown when the product answered");
  press(el, "aiadd");
  press(el, "OpenAI", 1);
  type(el, "aikey", "sk-x-0123456789");
  press(el, "Add");
  await flush();
  assert.ok(!el.innerHTML.includes("13:46"));
  for (const a of k.acts) assert.ok(!/northwind\.example|n4w9|4F2A/.test(JSON.stringify(a.input)), "no sample text goes to the clipboard");
});

test("nothing answered: every view still draws, with no invented computers, people or accounts", async () => {
  for (const view of ["settings", "ai", "link", "storage", "runtime", "install", "usage"]) {
    const el = fakeEl();
    const k = fakeCtx({}, { view, start: ["still"] });
    mount(el as unknown as HTMLElement, k.ctx);
    await flush();
    assert.ok(el.innerHTML.length > 100, `${view} drew nothing`);
    assert.ok(!/standard-ok/.test(el.innerHTML), `${view} shows a code comment`);
  }
  const el = fakeEl();
  mount(el as unknown as HTMLElement, fakeCtx({}, { view: "settings", start: ["still"] }).ctx);
  await flush();
  const w = words(el);
  assert.ok(!w.includes("Studio Mac mini") && !w.includes("Priya") && !w.includes("Claude Work"), w.slice(0, 300));
});

test("S4: the sign-in sheet shows the flow's link and code, asks the app's check, and finishes on its result", async () => {
  const el = fakeEl();
  const checks: unknown[] = [];
  let done = false;
  const k = fakeCtx(answers(), { view: "ai", start: [] });
  k.ctx.data = {
    ...k.ctx.data,
    act: async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); return a === "sys.sign-in" ? { flowId: "f1", url: "https://claude.example/auth", userCode: "AB-12", needsCode: false } : undefined; },
    get: async (q: string, i?: unknown) => { if (q === "sys.sign-in.check") { checks.push(i); return done ? { state: "done" } : { state: "waiting" }; } if (q === "sys.accounts") return null; return q === "sys.load" ? makeSysLoad() : null; },
  };
  const waits: (() => void)[] = [];
  (k.ctx as unknown as { later: (ms: number, f: () => void) => () => void }).later = (_ms, f) => { waits.push(f); return () => {}; };
  (k.ctx as unknown as { now: () => number }).now = () => 1;
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "signin");
  await flush();
  assert.ok(el.innerHTML.includes("AB-12"), "the code is shown");
  assert.ok(el.innerHTML.includes('href="https://claude.example/auth"'));
  waits.shift()!();
  await flush();
  assert.equal(checks.length, 1);
  done = true;
  waits.shift()!();
  await flush();
  assert.equal(checks.length, 2);
  assert.ok(!/disabled/.test(el.innerHTML.slice(el.innerHTML.indexOf("sheetdone") - 5, el.innerHTML.indexOf("sheetdone") + 80)), "Done opens when the check says done");
});

test("S4: a link that is not https is never linked", async () => {
  const el = fakeEl();
  const k = fakeCtx(answers(), { view: "ai", start: [] });
  k.ctx.data = { ...k.ctx.data, act: async (a: string) => (a === "sys.sign-in" ? { flowId: "f1", url: "javascript:alert(1)", userCode: "X", needsCode: false } : undefined), get: async (q: string) => (q === "sys.load" ? makeSysLoad() : null) };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "signin");
  await flush();
  assert.ok(!el.innerHTML.includes("javascript:"));
});

test("S6: a key said in the composer is not taken", async () => {
  const el = fakeEl();
  const k = fakeCtx(answers(), { view: "ai", start: ["still"] });
  const s = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  s.say!("sk-ant-SECRET0123456789abcdefgh");
  await flush();
  assert.ok(!k.acts.some((a) => a.a === "sys.key-add"));
  assert.ok(!JSON.stringify(k.acts).includes("SECRET"));
});

test("L-1: Copy says Copied only when the copy happened, and says so when it is not available", async () => {
  const na = Object.assign(new Error("not available"), { name: "NotAvailableError" });
  for (const ok of [true, false]) {
    const el = fakeEl();
    const k = fakeCtx(answers(), { view: "settings", start: ["still", "page=servers", "add=own"] });
    k.ctx.data = { ...k.ctx.data, act: async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); if (!ok) throw na; return undefined; } };
    mount(el as unknown as HTMLElement, k.ctx);
    await flush();
    press(el, "Copy");
    await flush();
    assert.equal(words(el).includes("Copied") || el.innerHTML.includes("Copied"), ok);
    assert.equal((k.actions as { type: string }[]).some((a) => a.type === "notice"), !ok);
  }
});
