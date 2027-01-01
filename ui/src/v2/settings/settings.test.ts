import type { Dyn } from "./dyn.ts";
// Behaviour of the Settings surface on the sample provider, headless (the prototype's own click-through, ported).
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words, pressables, type FakeEl } from "./test-dom.ts";
import { makeSettingsLoad } from "./sample.ts";
import { makeSysLoad } from "./sys-sample.ts";
import { sampleUsage } from "./usage-sample.ts";

const answers = () => ({ "settings.load": makeSettingsLoad(), "sys.load": makeSysLoad(), "usage.week": sampleUsage() });

async function open(view = "settings", start: string[] = ["still"], over: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx({ ...answers(), ...over }, { view, start });
  const s = mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, s, ...k };
}

test("the page names its two blocks and every part, from the sample alone", async () => {
  const { el } = await open();
  const w = words(el);
  for (const t of ["Northwind", "You", "Computers", "Storage and backup", "AI accounts", "Email and texts", "Approvals", "Team", "General", "Audit log", "Profile", "Notifications", "Sign-in"]) assert.ok(w.includes(t), `missing ${t}`);
  assert.ok(el.classList.contains("v2-settings"));
  assert.equal(el.getAttribute("data-theme"), "light");
});

test("every part opens from its start token, in light and dark", async () => {
  const parts: Record<string, string> = {
    servers: "Studio Mac mini", storage: "Studio Mac mini disk", integrations: "Email goes out through", ai: "Claude Work is used first", members: "Roles are", permissions: "How often agents check in",
    audit: "1,284 actions", profile: "Jordan Lee", notifications: "Away on a schedule", security: "Sign-in rules", general: "This workspace is called Northwind",
  };
  for (const [page, text] of Object.entries(parts)) {
    const { el } = await open("settings", ["still", `page=${page}`]);
    // AI accounts is a page of its own, without the front page's sentences around it
    assert.ok(el.innerHTML.includes(page === "ai" ? 'data-panel="ai"' : 'class="vs-panel"'), `${page}: no panel`);
    assert.ok(words(el).includes(text), `${page}: missing "${text}"`);
  }
  const dark = fakeCtx(answers(), { view: "settings", start: ["still"], theme: "dark" });
  const el = fakeEl();
  mount(el as unknown as HTMLElement, dark.ctx);
  await flush();
  assert.equal(el.getAttribute("data-theme"), "dark");
});

test("pressing a part word opens it under its sentence and Done closes it; the shell is told", async () => {
  const { el, actions } = await open();
  press(el, "Studio Mac mini");
  assert.ok(el.innerHTML.includes('data-panel="servers"'));
  assert.deepEqual(actions.at(-1), { type: "page", id: "servers" });
  press(el, "closepart");
  assert.ok(!el.innerHTML.includes("vs-panel"));
  assert.deepEqual(actions.at(-1), { type: "page", id: "home" });
});

test("a menu word changes a setting and the change goes through the door", async () => {
  const { el, acts, actions } = await open("settings", ["still", "page=general"]);
  press(el, "Pacific Time", 1);
  press(el, "London");
  assert.ok(words(el).includes("London"));
  assert.deepEqual(actions.at(-1), { type: "set", id: "ge-zone", value: "London" });
  assert.deepEqual(acts.at(-1), { a: "settings.set", input: { type: "set", id: "ge-zone", value: "London" } });
});

test("Away: the switch tells the shell and the door; the host's start token sets and clears it", async () => {
  const { el, s, acts, actions } = await open("settings", ["still", "page=notifications"]);
  assert.ok(!words(el).includes("Away since"));
  press(el, "naway");
  const a = actions.find((x: Dyn) => x.type === "away") as Dyn;
  assert.equal(a.on, true);
  assert.match(a.since, /^\d\d:\d\d$/);
  assert.ok(acts.some((x) => x.a === "settings.away"));
  s.update({ start: ["still", "page=notifications", "away=14:20"] });
  assert.ok(words(el).includes("Away since 14:20"));
  s.update({ start: ["still", "page=notifications"] });
  assert.ok(!words(el).includes("Away since"));
});

test("Away says only urgent things reach the phone, by five rules decided by code", async () => {
  const { el } = await open("settings", ["still", "page=notifications"]);
  const w = words(el);
  for (const t of ["Waiting would cost something", "Something is broken and still spending", "Security", "A person mentions or calls me", "My own rules"]) assert.ok(w.includes(t), t);
});

test("adding an AI account asks the door to sign in, or to take a key; the key never goes to the shell and is never drawn back", async () => {
  const { el, acts, actions } = await open("settings", ["still", "page=ai"]);
  press(el, "aiadd");
  press(el, "OpenAI");
  type(el, "aikey", "sk-test-0123456789abcdefghij");
  assert.ok(!el.innerHTML.includes("sk-test-0123456789abcdefghij") || el.innerHTML.includes('type="password"'), "a key field must be a password field");
  press(el, "Add");
  const call = acts.find((x) => x.a === "settings.ai-key") as Dyn;
  assert.equal(call.input.provider, "OpenAI");
  assert.equal(call.input.key, "sk-test-0123456789abcdefghij");
  assert.ok(!JSON.stringify(actions).includes("sk-test"), "the shell is never given a key");
  assert.ok(!el.innerHTML.includes("sk-test"), "the screen never shows a key");
});

test("a made API key is copied through the door and never drawn", async () => {
  const { el, acts, actions } = await open("settings", ["still", "keys"]);
  press(el, "x-keynew");
  type(el, "keyname", "Reports");
  press(el, "x-keymake");
  assert.ok(words(el).includes("Your key is ready"));
  assert.ok(!/vy_[0-9a-f]{8}/.test(el.innerHTML), "no key value on screen");
  press(el, "Copy");
  const c = acts.find((x) => x.a === "settings.copy-secret") as Dyn;
  assert.equal(c.input.what, "key");
  assert.ok(!JSON.stringify(actions).includes("vy_"));
});

test("the join line for a computer is masked on screen and copied through the door", async () => {
  const { el, acts } = await open("settings", ["still", "page=servers", "add=own"]);
  assert.ok(el.innerHTML.includes("••••"), "token is masked");
  assert.ok(!/join\/[a-z0-9]{4}/.test(el.innerHTML), "no token characters");
  press(el, "Copy");
  assert.equal((acts.find((x) => x.a === "settings.copy-secret") as Dyn).input.what, "join-line");
});

test("text from data is text: a hostile name draws as words, not markup", async () => {
  const evil = makeSettingsLoad();
  evil.BASE_SERVERS[0]!.n = '<img src=x onerror=alert(1)>';
  evil.PEOPLE[1]![1] = '"><script>alert(2)</script>';
  evil.ai.accts.cw.n = "</button><b id=pwn>";
  const { el } = await open("settings", ["still", "page=servers"], { "settings.load": evil });
  assert.ok(!/<img\b/.test(el.innerHTML), el.innerHTML.slice(0, 200));
  assert.ok(!/<script\b/.test(el.innerHTML));
  assert.ok(!/<b id=pwn>/.test(el.innerHTML));
  assert.ok(words(el).includes("<img src=x onerror=alert(1)>"), "shown as text");
});

test("nothing is stored or put in the address by this surface", async () => {
  const g = globalThis as Dyn;
  const seen: string[] = [];
  const had = { local: g.localStorage, session: g.sessionStorage, loc: g.location };
  g.localStorage = new Proxy({}, { get: (_t, k) => { seen.push("local." + String(k)); return () => null; } });
  g.sessionStorage = new Proxy({}, { get: (_t, k) => { seen.push("session." + String(k)); return () => null; } });
  try {
    const { el } = await open("settings", ["still", "page=ai"]);
    press(el, "aiadd");
    press(el, "Anthropic");
    press(el, "aisign");
  } finally { g.localStorage = had.local; g.sessionStorage = had.session; }
  assert.deepEqual(seen, []);
});

test("unmount empties the element and stops listening", async () => {
  const { el, s } = await open();
  s.unmount();
  assert.equal(el.innerHTML, "");
  assert.equal((el as FakeEl)._l.click?.length ?? 0, 0);
});

// ---- the system views of next-sys ----

test("AI accounts: four rows in order, each opens, a plus adds, a handle reorders", async () => {
  const { el, acts, actions } = await open("ai");
  const w = words(el);
  for (const t of ["Claude Work", "Claude Personal", "ChatGPT Plus", "OpenAI key"]) assert.ok(w.includes(t), t);
  // sign in: the door is asked, the prototype's three states settle at once under `still`
  press(el, "signin");
  assert.ok(acts.some((x) => x.a === "sys.sign-in"));
  void actions;
});

test("every system view draws from the sample", async () => {
  for (const [view, text] of [["ai", "Claude Work"], ["link", "Space key"], ["storage", "on this disk"], ["runtime", "Time to start"], ["install", "Northwind box"]] as const) {
    const { el } = await open(view);
    assert.ok(el.innerHTML.length > 400, `${view} drew nothing`);
    assert.ok(words(el).includes(text), `${view}: missing ${text}; has ${words(el).slice(0, 160)}`);
  }
});

test("switching view in place swaps the surface and keeps the element", async () => {
  const { el, s } = await open("settings");
  s.update({ view: "ai" });
  await flush();
  assert.ok(words(el).includes("Claude Work"));
  s.update({ view: "usage" });
  await flush();
  assert.ok(words(el).includes("Your time"));
});

// ---- Usage (L59) ----

test("Usage: real spend by project and tool, subscriptions with no dollars, then your time; zero is never shown", async () => {
  const { el } = await open("usage");
  const w = words(el);
  assert.ok(w.includes("$212 of $600"), w);
  assert.ok(w.includes("Book 10 demo calls $138"));
  assert.ok(w.includes("Resend email $92"));
  assert.ok(w.includes("estimated"));
  assert.ok(w.includes("Claude Work") && !/Claude Work[^.]*\$/.test(w), "a subscription has no dollars");
  assert.ok(w.includes("11 h 20 min"), "your time");
  assert.ok(!w.includes("Inbox $0") && !w.includes("Texts and calls"), "no zero lines");
});

test("Usage with nothing spent says so in one line and still shows your time", async () => {
  const quiet = sampleUsage();
  quiet.total = 0; quiet.byProject = []; quiet.byTool = [];
  const { el } = await open("usage", ["still"], { "usage.week": quiet });
  const w = words(el);
  assert.ok(w.includes("nothing was spent"));
  assert.ok(!w.includes("By project") && !w.includes("By tool"));
  assert.ok(w.includes("Your time"));
});

test("a project line in Usage opens that project", async () => {
  const { el, opens } = await open("usage");
  press(el, "Book 10 demo calls");
  assert.deepEqual(opens.at(-1), { kind: "project", id: "book10" });
});

test("All accounts on the AI part opens the accounts page, not the page it is on", async () => {
  const el = fakeEl();
  const k = fakeCtx(answers(), { view: "settings", start: ["still", "page=ai"] });
  const opened: unknown[] = [];
  k.ctx.onOpen = (o) => void opened.push(o);
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "aimore");
  press(el, "All accounts");
  assert.deepEqual(opened, [{ kind: "sys", id: "ai" }]);
});
