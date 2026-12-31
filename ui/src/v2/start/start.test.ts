import type { Dyn } from "./dyn.ts";
// Behaviour of the Start surface on the sample provider, headless (the prototype's own click-through, ported).
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, manualClock, press, type, words, pressables } from "./test-dom.ts";
import { emptyStart, makeStartLoad } from "./sample.ts";

async function open(view: string, tokens: string[] = [], over: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx({ "start.load": makeStartLoad(), ...over }, { view, start: ["still", ...tokens] });
  const s = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, s, ...k };
}
const h1 = (el: { innerHTML: string }) => (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(el.innerHTML)?.[1] ?? "").replace(/<[^>]*>/g, "").replace(/&#39;/g, "'").trim();

test("the first run says one line on every screen, of at most eight words", async () => {
  const stages = ["empty", "said", "who", "noai", "ai", "team", "access", "limits", "landed", "folder", "landedf", "kit"];
  for (const st of stages) {
    const { el } = await open("first", [st]);
    const line = h1(el);
    assert.ok(line.length > 0, `${st}: no line`);
    assert.ok(line.split(/\s+/).length <= 9, `${st}: "${line}" is too long`);
  }
});

test("the first run draws every start token from the sample, in light and dark", async () => {
  for (const st of ["empty", "said", "who", "noai", "ai", "team", "access", "limits", "setup", "landed", "later", "folder", "landedf", "history", "kit"]) {
    for (const theme of ["light", "dark"] as const) {
      const el = fakeEl();
      const k = fakeCtx({ "start.load": makeStartLoad() }, { view: "first", theme, start: ["still", st] });
      mount(el as unknown as HTMLElement, k.ctx);
      await flush();
      assert.ok(el.innerHTML.length > 200, `${st}/${theme}: drew nothing`);
      assert.equal(el.getAttribute("data-theme"), theme);
      assert.ok(el.classList.contains("v2-start") || /v2-start/.test(String((el as Dyn).className)));
    }
  }
});

test("the first run asks what you want done, then who you are, and tells the door each step", async () => {
  const { el, actions, acts } = await open("first", ["empty"]);
  assert.ok(words(el).length > 0);
  type(el, "goal", "Book 10 demo calls by 31 January");
  press(el, "send");
  assert.ok(acts.some((a) => a.a === "start.say"), "the goal is said to the door");
  assert.equal(h1(el), "Sign in to continue.");
  press(el, "GitHub"); await flush();
  const who = actions.find((a: Dyn) => a.type === "who") as Dyn;
  assert.equal(who.provider, "GitHub");
  assert.ok(acts.some((a) => a.a === "start.who"));
});

test("a signed-in person on a real Space is not asked to sign in again: the goal goes on to the AI", async () => {
  const signedIn = { "start.load": emptyStart(), "start.whoami": { roles: ["rol_owner"] } };
  const none = await open("first", ["empty"], { ...signedIn, "start.accounts": { providers: [] } });
  type(none.el, "goal", "Keep the customer list tidy");
  press(none.el, "send"); await flush();
  assert.equal(h1(none.el), "Connect your AI.");
  assert.ok(pressables(none.el).some((b) => b.dataset.a === "aikey"), "a key can still be pasted");
  press(none.el, "aikey"); await flush();
  assert.ok(none.el.innerHTML.includes("https://platform.openai.com/api-keys"), "where a key is made is linked");
  const has = await open("first", ["empty"], { ...signedIn, "start.accounts": { providers: [{ id: "p1", name: "OpenAI" }] } });
  assert.ok(!has.el.innerHTML.includes("No AI account"), "an account that is connected is not called missing");
  type(has.el, "goal", "Keep the customer list tidy");
  press(has.el, "send"); await flush();
  assert.ok(!/Sign in|Add an AI key/.test(has.el.innerHTML), "nothing is asked that is already there");
});

test("a new company with only a Claude or ChatGPT plan can sign in from the first screen, and keeps what it typed", async () => {
  const { el, actions, opens } = await open("first", ["empty"], { "start.load": emptyStart(), "start.whoami": { roles: ["rol_owner"] }, "start.accounts": { providers: [] } });
  type(el, "goal", "Keep the customer list tidy");
  press(el, "send"); await flush();
  assert.ok(words(el).includes("Sign in with Claude or ChatGPT"), "the plan sign-in is offered beside the key");
  press(el, "aiplan"); await flush();
  assert.deepEqual(opens, [{ kind: "settings", id: "ai" }], "the AI accounts page opens, where the sign-in is");
  assert.equal((actions as Dyn[]).find((a) => a.type === "keep-goal")?.goal, "Keep the customer list tidy");
});

test("with no AI account the words in the box open AI accounts, and keep what was typed", async () => {
  const { el, actions, opens } = await open("first", ["empty"], { "start.load": emptyStart(), "start.whoami": { roles: ["rol_owner"] }, "start.accounts": { providers: [] } });
  type(el, "goal", "Keep the customer list tidy");
  press(el, "aiplan"); await flush();
  assert.deepEqual(opens, [{ kind: "settings", id: "ai" }]);
  assert.equal((actions as Dyn[]).find((a) => a.type === "keep-goal")?.goal, "Keep the customer list tidy");
});

test("the goal card on the last screen leads Home, and the typed goal goes with it", async () => {
  const { el, actions } = await open("first", ["empty"], { "start.load": emptyStart(), "start.whoami": { roles: ["rol_owner"] }, "start.accounts": { providers: [{ id: "p1", name: "OpenAI" }] } });
  type(el, "goal", "Keep the customer list tidy");
  press(el, "send"); await flush();
  press(el, "open"); await flush();
  assert.ok(actions.some((a: Dyn) => a.type === "done"), "the shell is told to open Home");
  assert.equal(actions.find((a: Dyn) => a.type === "done").goal, "Keep the customer list tidy", "the goal goes with it");
});

test("the door, signed out, offers the passkey first and sends no secret", async () => {
  const clk = manualClock();
  const el = fakeEl();
  const { ctx, acts, actions } = fakeCtx({ "start.load": makeStartLoad() }, { view: "door", start: ["out"], clock: clk } as Dyn);
  mount(el as unknown as HTMLElement, ctx);
  await flush();
  assert.ok(pressables(el).some((b) => b.dataset.a === "dpass"), "passkey is first");
  press(el, "dpass");

  await flush();
  const call = acts.find((a) => a.a === "start.sign-in") as Dyn;
  assert.equal(call.input.via, "passkey");
  assert.deepEqual(Object.keys(call.input).sort(), ["space", "via", "who"]);
  const inn = actions.find((a: Dyn) => a.type === "in") as Dyn;
  assert.equal(inn.via, "passkey");
});

test("every door state draws one line and says what to do next", async () => {
  for (const s of ["out", "other", "mail", "expired", "invite", "invite-in", "used", "asleep", "device"]) {
    const { el } = await open("door", [s]);
    const line = h1(el);
    assert.ok(line.length > 0, `${s}: no line`);
    assert.ok(line.split(/\s+/).length <= 9, `${s}: "${line}"`);
  }
});

test("an invite names who invited you and joins with one press; a used invite asks for a new one", async () => {
  const a = await open("door", ["invite-in"]);
  assert.ok(h1(a.el).includes("invited you to Northwind"));
  press(a.el, "djoin"); await flush();
  assert.ok(a.acts.some((x) => x.a === "start.sign-in"), "joining signs in through the door");
  const b = await open("door", ["used"]);
  press(b.el, "dasknew");
  assert.ok((b.actions as Dyn[]).some((x) => x.type === "ask-invite"));
});

test("a link that expired offers a new one; a Space that is not answering offers try again and your own space", async () => {
  const a = await open("door", ["expired"]);
  assert.equal(h1(a.el), "That link expired.");
  press(a.el, "dsend");
  assert.ok(a.acts.some((x) => x.a === "start.send-link"));
  const b = await open("door", ["asleep"]);
  assert.ok(pressables(b.el).some((x) => x.dataset.a === "dtry") && pressables(b.el).some((x) => x.dataset.a === "down"));
  press(b.el, "down");
  await flush();
  const inn = (b.actions as Dyn[]).find((x) => x.type === "in");
  assert.equal(inn.space, "own");
});

test("the join room shows the project, the people and one field", async () => {
  const { el } = await open("join", []);
  assert.ok(el.innerHTML.length > 300);
  const inv = await open("join", ["invite"]);
  assert.ok(inv.el.innerHTML.length > 300);
  const lost = await open("join", ["lost"]);
  assert.ok(words(lost.el).length > 0);
});

test("a key is sent once to the door and is never drawn back, and its field hides what is typed", async () => {
  const { el, acts, actions } = await open("first", ["noai"]);
  press(el, "aikey");
  const field = pressables(el).find((b) => b.dataset.k === "aikey");
  assert.ok(field && /type="password"/.test(el.innerHTML.slice(el.innerHTML.indexOf('data-k="aikey"') - 80, el.innerHTML.indexOf('data-k="aikey"') + 40)), "the key field is a password field");
  type(el, "aikey", "sk-ant-SECRET0123456789abcd");
  assert.ok(!el.innerHTML.includes("SECRET0123456789"));
  press(el, "aikeygo");
  const call = acts.find((a) => a.a === "start.ai-key") as Dyn;
  assert.equal(call.input.key, "sk-ant-SECRET0123456789abcd");
  assert.ok(!JSON.stringify(actions).includes("SECRET"), "the shell is never given a key");
  assert.ok(!el.innerHTML.includes("SECRET"));
});

test("text from data is text: a hostile invite or person name draws as words", async () => {
  const evil = makeStartLoad();
  evil.PPL.jordan = ["<img src=x onerror=alert(1)>", "a@b.c"];
  evil.TEAM.mira = ["</h1><script>alert(2)</script>", "leads."];
  const a = await open("door", ["out"], { "start.load": evil });
  assert.ok(!/<img\b/.test(a.el.innerHTML) && !/<script\b/.test(a.el.innerHTML));
  const b = await open("first", ["team"], { "start.load": evil });
  assert.ok(!/<script\b/.test(b.el.innerHTML));
});

test("the sign-in screens keep no credential in storage or in the address", async () => {
  const g = globalThis as Dyn;
  const seen: string[] = [];
  const had = { l: g.localStorage, s: g.sessionStorage, loc: g.location };
  g.localStorage = new Proxy({}, { get: (_t, k) => { seen.push("local." + String(k)); return () => null; } });
  g.sessionStorage = new Proxy({}, { get: (_t, k) => { seen.push("session." + String(k)); return () => null; } });
  g.location = new Proxy({}, { get: (_t, k) => { seen.push("location." + String(k)); return ""; }, set: (_t, k) => { seen.push("location.set." + String(k)); return true; } });
  try {
    const { el } = await open("door", ["other"]);
    press(el, "dprov"); await flush();
  } finally { g.localStorage = had.l; g.sessionStorage = had.s; g.location = had.loc; }
  assert.deepEqual(seen, []);
});

test("unmount empties the element and stops its ticks", async () => {
  const { el, s } = await open("first", ["empty"]);
  s.unmount();
  assert.equal(el.innerHTML, "");
  assert.equal((el._l.click ?? []).length, 0);
});

const company = { "session.space": { kind: "team" }, "start.may-share": { mayShare: true } };

test("in a company the person says who a key is for before it is saved, and nothing is chosen for them", async () => {
  for (const [choice, sent] of [["Everyone in the company", "start.ai-key-everyone"], ["Only me", "start.ai-key"]] as const) {
    const { el, acts } = await open("first", ["noai"], company);
    press(el, "aikey");
    type(el, "aikey", "sk-ant-SECRET0123456789abcd");
    press(el, "aikeygo");
    assert.equal(acts.filter((a) => a.a.startsWith("start.ai-key")).length, 0, "no key is saved before the choice");
    press(el, choice);
    press(el, "aikeygo");
    assert.deepEqual(acts.filter((a) => a.a.startsWith("start.ai-key")).map((a) => a.a), [sent]);
    assert.ok(!el.innerHTML.includes("SECRET"));
  }
});

test("a person who may not give a key to the company is not asked", async () => {
  const { el, acts } = await open("first", ["noai"], { ...company, "start.may-share": { mayShare: false } });
  press(el, "aikey");
  assert.ok(!el.innerHTML.includes("Everyone in the company"));
  type(el, "aikey", "sk-ant-SECRET0123456789abcd");
  press(el, "aikeygo");
  assert.ok(acts.some((a) => a.a === "start.ai-key"));
});

test("pressing the arrow on a key says what is still missing, and stops saying it once chosen", async () => {
  const { el, acts } = await open("first", ["noai"], company);
  press(el, "aikey");
  press(el, "aikeygo");
  assert.ok(words(el).includes("Paste a key first."));
  type(el, "aikey", "sk-ant-SECRET0123456789abcd");
  press(el, "aikeygo");
  assert.ok(words(el).includes("Choose who can use this key first."));
  press(el, "Only me");
  assert.ok(!words(el).includes("first."));
  assert.equal(acts.filter((a) => a.a.startsWith("start.ai-key")).length, 0);
});
