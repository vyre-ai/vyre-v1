// Step 5, ai: what a person sees and what gets sent. A fake frame stands in; the server answers from a table; timers are moved by hand.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, words, type FakeEl } from "../start/test-dom.ts";
import { aiStep } from "./ai.ts";
import type { StepCtx } from "./types.ts";

const hadNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const computer = (platform: string): void => { Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform, userAgent: "" } }); };
test.beforeEach(() => { mock.timers.enable({ apis: ["setTimeout"] }); computer(""); });
test.afterEach(() => { mock.timers.reset(); if (hadNavigator) Object.defineProperty(globalThis, "navigator", hadNavigator); });

type Answer = (input: Record<string, unknown>) => unknown;
const LINK = "https://claude.ai/oauth/authorize?x=1";
const KEY = "sk-ant-api03-SECRETSECRET";
const refuse = (code: string, message = code): never => { throw Object.assign(new Error(message), { code }); };
const started = (over: Record<string, unknown> = {}): Answer => () => ({ flowId: "f1", url: LINK, needsCode: true, instruction: "", ...over });
const saved: Answer = () => ({ provider: { id: "p1" } });

function frame(o: { answers?: Record<string, Answer>; facts?: Record<string, unknown>; place?: string; noCall?: boolean } = {}) {
  const floor = fakeEl(), under = fakeEl();
  const seen = { done: [] as unknown[], later: 0, set: [] as unknown[], calls: [] as [string, Record<string, unknown>][], head: "", who: [] as string[] };
  const answers: Record<string, Answer> = { "providers.local_signins": () => ({ claudeCode: false, codex: false }), ...o.answers };
  const stop = new AbortController();
  const c = {
    floor, under, facts: { how: "new", name: "Maya", agent: { name: "Juno" }, ...o.facts }, signal: stop.signal,
    env: { place: o.place ?? "this computer" },
    head: (t: string, soft = "") => { seen.head = `${t} ${soft}`.trim(); },
    who: (s: string) => { seen.who.push(s); },
    set: (p: unknown) => { seen.set.push(p); },
    after: (ms: number, fn: () => void) => { setTimeout(() => { if (!stop.signal.aborted) fn(); }, ms); },
    call: o.noCall ? null : async (cap: string, input: Record<string, unknown>) => { seen.calls.push([cap, input]); return answers[cap]!(input); },
    done: (p?: unknown) => { seen.done.push(p); }, later: () => { seen.later++; }, back: () => undefined,
  } as unknown as StepCtx;
  aiStep.open(c);
  const sent = (cap: string) => seen.calls.filter((x) => x[0] === `providers.${cap}`).map((x) => x[1]);
  return { floor, under, seen, stop, sent, answers };
}
type F = ReturnType<typeof frame>;
const fire = (el: FakeEl, type: string, target: unknown, more: Record<string, unknown> = {}) => { for (const f of [...(el._l[type] ?? [])]) f({ target, preventDefault: () => undefined, ...more }); };
const thing = (a: string, k?: string) => { const t = { dataset: { a, ...(k ? { k } : {}) }, textContent: "", closest: () => t }; return t; };
const choose = async (f: F, k: string) => { fire(f.floor, "click", thing("ai", k)); await flush(); };
const press = async (f: F, a: string) => { const t = thing(a); fire(f.under, "click", t); await flush(); return t; };
const paste = async (f: F, k: string, value: string) => { fire(f.under, "input", { dataset: { k }, value }, { inputType: "insertFromPaste" }); await flush(); };
const enter = async (f: F, k: string, value: string) => { fire(f.under, "keydown", { dataset: { k }, value }, { key: "Enter" }); await flush(); };
const tick = async (ms = 3000) => { mock.timers.tick(ms); await flush(); };

test("the assistant is asleep, and the four choices show at once with what was found", async () => {
  const f = frame({ answers: { "providers.local_signins": () => ({ claudeCode: true, codex: false }) } });
  assert.equal(f.seen.head, "Juno is asleep. It needs an AI to think with.");
  assert.deepEqual(f.seen.who, ["resting"]);
  assert.equal(words(f.floor), "Claude Sign in ChatGPT Sign in Grok Sign in Your key Paste it");
  await flush();
  assert.equal(words(f.floor), "Claude On this computer ChatGPT Sign in Grok Sign in Your key Paste it");
  assert.equal(words(f.under), "You already pay for one. It works here too. Later");
});

test("when the look for sign-ins fails there are none, and an assistant with no name is Your agent", async () => {
  const f = frame({ facts: { agent: undefined }, answers: { "providers.local_signins": () => refuse("unreachable") } });
  await flush();
  assert.equal(f.seen.head, "Your agent is asleep. It needs an AI to think with.");
  assert.equal(words(f.under), "Use the one you already pay for. Later");
});

test("already awake goes on, no server means later, and Later is later", async () => {
  const a = frame({ facts: { awake: true } });
  assert.deepEqual(a.seen.done, [{ awake: true }]);
  assert.equal(a.seen.calls.length, 0);
  assert.equal(frame({ noCall: true }).seen.later, 1);
  const b = frame();
  await press(b, "later");
  assert.equal(b.seen.later, 1);
  assert.equal(b.seen.done.length, 0);
});

test("one found on this Mac is one press, with the Keychain hint, and done once", async () => {
  computer("MacIntel");
  const f = frame({ answers: { "providers.local_signins": () => ({ claudeCode: true, codex: true }), "providers.subscription_start": started(), "providers.subscription_complete": saved } });
  await flush();
  await choose(f, "claude");
  assert.equal(words(f.under), "Use Claude Another account If your computer asks, choose Always Allow.");
  assert.equal(f.sent("subscription_start").length, 0);
  await press(f, "use");
  await press(f, "use");
  const [start] = f.sent("subscription_start");
  assert.equal(start!.providerKey, "claude-code");
  assert.equal(start!.local, true);
  assert.ok(start!.idempotencyKey);
  assert.deepEqual(f.sent("subscription_complete"), [{ flowId: "f1" }]);
  await tick(2000);
  assert.deepEqual(f.seen.done, [{ awake: true }]);
  assert.equal(f.seen.who.at(-1), "awake");
});

test("no hint on a server, a refused local sign-in says why, and Another account signs in", async () => {
  const f = frame({ place: "my server", answers: { "providers.local_signins": () => ({ claudeCode: true }), "providers.subscription_start": () => refuse("x.y", "There is no Claude sign-in on this computer.") } });
  await flush();
  await choose(f, "claude");
  assert.ok(!words(f.under).includes("Always Allow"));
  await press(f, "use");
  assert.ok(words(f.under).includes("There is no Claude sign-in on this computer."));
  f.answers["providers.subscription_start"] = started();
  await press(f, "other");
  assert.equal(f.sent("subscription_start").at(-1)!.local, undefined);
  assert.ok(words(f.under).includes("Open Claude"));
});

test("Claude: open the page, paste the code, awake; typing sends nothing", async () => {
  const f = frame({ answers: { "providers.subscription_start": started(), "providers.subscription_complete": saved } });
  await choose(f, "claude");
  assert.match(f.under.innerHTML, /<a [^>]*target="_blank" rel="noopener" href="https:\/\/claude\.ai\/oauth\/authorize\?x=1">Open Claude<\/a>/);
  assert.equal(words(f.under), "1 Open Claude 2 Back");
  assert.match(f.floor.innerHTML, /wl-ai-ap wl-ai-dim" data-a="ai" data-k="gpt"/);
  assert.match(f.floor.innerHTML, /wl-ai-ap" data-a="ai" data-k="claude"/);
  assert.equal((await press(f, "open")).textContent, "Opened");
  fire(f.under, "input", { dataset: { k: "code" }, value: "abcdef123" }, { inputType: "insertText" });
  await flush();
  assert.equal(f.sent("subscription_complete").length, 0);
  await paste(f, "code", "  abcdef123#st  ");
  fire(f.under, "change", { dataset: { k: "code" }, value: "abcdef123#st" });
  await flush();
  assert.deepEqual(f.sent("subscription_complete"), [{ flowId: "f1", code: "abcdef123#st" }]);
  await tick(2000);
  assert.deepEqual(f.seen.done, [{ awake: true }]);
  assert.ok(!JSON.stringify([f.seen.done, f.seen.set]).includes("abcdef"));
});

test("a wrong code says so in plain words and the field is open again", async () => {
  const f = frame({ answers: { "providers.subscription_start": started(), "providers.subscription_complete": () => refuse("provider.refused", "Claude did not take that code.") } });
  await choose(f, "claude");
  await enter(f, "code", "no way");
  assert.ok(words(f.under).includes("That does not look like the code."));
  assert.equal(f.sent("subscription_complete").length, 0);
  await paste(f, "code", "abcdef123");
  assert.match(f.under.innerHTML, /role="alert">Claude did not take that code\. Press Open Claude for a new code\.</);
  assert.doesNotMatch(f.under.innerHTML, /<input[^>]*disabled/);
  assert.ok(!f.under.innerHTML.includes("abcdef123"));
  f.answers["providers.subscription_complete"] = saved;
  await enter(f, "code", "abcdef123");
  await tick(2000);
  assert.equal(f.seen.done.length, 1);
});

test("ChatGPT shows its code and finds out by asking every few seconds, through a lost connection", async () => {
  {
    const turns: (() => unknown)[] = [() => ({ waiting: true }), () => refuse("validation.precondition_failed"), () => refuse("unreachable"), () => refuse("provider.network"), () => saved({})];
    const f = frame({ answers: { "providers.subscription_start": started({ needsCode: false, userCode: "HK4Q-7TWD" }), "providers.subscription_complete": () => turns.shift()!() } });
    await choose(f, "gpt");
    assert.equal(words(f.under), "1 Your code HK4Q-7TWD 2 Open ChatGPT Back");
    assert.equal(f.sent("subscription_start")[0]!.providerKey, "codex");
    assert.equal(f.sent("subscription_complete").length, 0);
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(f.sent("subscription_complete").length, 5);
    await tick(2000);
    assert.deepEqual(f.seen.done, [{ awake: true }]);
    await tick();
    assert.equal(f.sent("subscription_complete").length, 5);
  }
});

test("a refusal stops the asking, and so do 15 minutes", async () => {
  {
    const f = frame({ answers: { "providers.subscription_start": started({ needsCode: false }), "providers.subscription_complete": () => refuse("provider.refused", "Grok said no.") } });
    await choose(f, "grok");
    assert.equal(words(f.under), "1 Open Grok 2 Press Allow there Back");
    await tick();
    await tick();
    assert.equal(f.sent("subscription_complete").length, 1);
    assert.ok(words(f.under).includes("Grok said no."));
    f.answers["providers.subscription_complete"] = () => ({ waiting: true });
    await choose(f, "grok");
    await tick(15 * 60_000);
    assert.ok(words(f.under).includes("The sign-in took too long."));
    const n = f.sent("subscription_complete").length;
    await tick();
    assert.equal(f.sent("subscription_complete").length, n);
    assert.equal(f.seen.done.length, 0);
  }
});

test("Back, another choice and leaving each end the older sign-in: no late answer counts", async () => {
  {
    for (const leave of ["back", "other choice", "abort"]) {
      let answer: (v: unknown) => void = () => undefined;
      const f = frame({ answers: { "providers.subscription_start": started({ needsCode: false }), "providers.subscription_complete": () => new Promise((r) => { answer = r; }) } });
      await choose(f, "gpt");
      await tick();
      if (leave === "back") await press(f, "back");
      else if (leave === "other choice") await choose(f, "key");
      else f.stop.abort();
      const shown = f.under.innerHTML;
      answer({ provider: { id: "p1" } });
      await flush();
      await tick();
      assert.equal(f.seen.done.length, 0, leave);
      assert.equal(f.under.innerHTML, shown, leave);
      assert.equal(f.sent("subscription_complete").length, 1, leave);
      if (leave === "back") assert.equal(words(f.under), "Use the one you already pay for. Later");
    }
  }
});

test("only an https page is opened, and a code-like error is not shown", async () => {
  const f = frame({ answers: { "providers.subscription_start": started({ url: "javascript:alert(1)" }) } });
  await choose(f, "claude");
  assert.ok(!f.under.innerHTML.includes("javascript:"));
  assert.ok(words(f.under).includes("The sign-in page could not be opened."));
  const g = frame({ answers: { "providers.subscription_start": () => refuse("internal.error") } });
  await choose(g, "claude");
  assert.ok(words(g.under).includes("The sign-in could not start."));
  assert.ok(!words(g.under).includes("internal.error"));
});

test("a pasted key is saved once, and is never drawn", async () => {
  const f = frame({ answers: { "providers.add": saved } });
  await choose(f, "key");
  assert.match(f.under.innerHTML, /type="password" placeholder="Paste a key from any provider"/);
  await paste(f, "key", ` ${KEY} `);
  await enter(f, "key", KEY);
  assert.equal(f.sent("add").length, 1);
  const { idempotencyKey, ...add } = f.sent("add")[0]!;
  assert.ok(idempotencyKey);
  assert.deepEqual(add, { providerKey: "anthropic", connection: "api_key", apiKey: KEY, scope: "mine" });
  await tick(2000);
  assert.deepEqual(f.seen.done, [{ awake: true }]);
  assert.ok(![f.under.innerHTML, f.floor.innerHTML, JSON.stringify(f.seen.set)].join().includes("SECRET"));
});

test("an unknown key is not sent, and a failed save never repeats the server or the key", async () => {
  const f = frame({ answers: { "providers.add": () => refuse("x.y", `The key ${KEY} is bad.`) } });
  await choose(f, "key");
  await enter(f, "key", "whatisthis");
  assert.ok(words(f.under).includes("Vyre does not know this kind of key. Press Later and add it in Settings."));
  assert.equal(f.sent("add").length, 0);
  await enter(f, "key", KEY);
  assert.ok(words(f.under).includes("Could not save this key. Check it and try again."));
  assert.ok(!f.under.innerHTML.includes("SECRET"));
  assert.equal(f.seen.done.length, 0);
});

test("a sign-in file that no longer signs in opens the normal sign-in, with the reason", async () => {
  const f = frame({ answers: {
    "providers.local_signins": () => ({ claudeCode: true }),
    "providers.subscription_start": (i) => (i["local"] ? refuse("validation.precondition_failed") : started()(i)),
  } });
  await flush();
  await choose(f, "claude");
  await press(f, "use");
  assert.ok(words(f.under).includes("There is no Claude sign-in on this computer. Sign in here."));
  assert.ok(words(f.under).includes("Open Claude"));
  assert.equal(f.sent("subscription_start").length, 2);
  assert.equal(f.seen.done.length, 0);
});

test("on a server, what was found is not called this Mac", async () => {
  const f = frame({ place: "my server", answers: { "providers.local_signins": () => ({ claudeCode: true }) } });
  await flush();
  assert.ok(words(f.floor).includes("Claude On your server"));
});

test("a refused Claude code starts a new sign-in by itself, keeps the reason, and the right code then works", async () => {
  let n = 0;
  const f = frame({ answers: {
    "providers.subscription_start": () => ({ flowId: `f${++n}`, url: LINK, needsCode: true }),
    "providers.subscription_complete": (i) => (i["flowId"] === "f1" ? refuse("provider.auth_failed", "Claude did not accept that code. It may have expired. Start again.") : saved(i)),
  } });
  await choose(f, "claude");
  await enter(f, "code", "wrongcode1");
  assert.equal(f.sent("subscription_start").length, 2);
  assert.ok(words(f.under).includes("Claude did not accept that code. It may have expired. Press Open Claude for a new code."));
  assert.doesNotMatch(f.under.innerHTML, /<input[^>]*disabled/);
  await enter(f, "code", "goodcode1");
  assert.equal(f.sent("subscription_complete").at(-1)!["flowId"], "f2");
});

test("a code that never reached the server keeps the same sign-in", async () => {
  const f = frame({ answers: { "providers.subscription_start": started(), "providers.subscription_complete": () => refuse("unreachable", "Vyre can not be reached.") } });
  await choose(f, "claude");
  await enter(f, "code", "goodcode1");
  assert.equal(f.sent("subscription_start").length, 1);
  assert.doesNotMatch(f.under.innerHTML, /<input[^>]*disabled/);
});

test("a sign-in on this computer that the server can not read opens the normal one", async () => {
  const f = frame({ answers: {
    "providers.local_signins": () => ({ codex: true }),
    "providers.subscription_start": (i) => (i["local"] ? refuse("validation.bad_input", "The sign-in on this computer could not be read. Sign in instead.") : started({ needsCode: false })(i)),
  } });
  await flush();
  await choose(f, "gpt");
  await press(f, "use");
  assert.ok(words(f.under).includes("There is no ChatGPT sign-in on this computer. Sign in here."));
  assert.ok(words(f.under).includes("Open ChatGPT"));
});

test("the agent is seen awake for a moment before the next step", async () => {
  {
    const f = frame({ answers: { "providers.subscription_start": started(), "providers.subscription_complete": saved } });
    await choose(f, "claude");
    await enter(f, "code", "goodcode1");
    assert.equal(f.seen.head, "Juno is awake.");
    assert.equal(f.seen.who.at(-1), "awake");
    assert.equal(words(f.under), "");
    await tick(1900);
    assert.equal(f.seen.done.length, 0);
    await tick(100);
    assert.deepEqual(f.seen.done, [{ awake: true }]);
  }
});

test("a lost connection to Vyre itself, as the app really reports it, keeps the sign-in going", async () => {
  const gone = (): never => { throw new TypeError("Failed to fetch"); };
  for (const lost of [gone, () => refuse("network")]) {
    const turns: (() => unknown)[] = [lost, () => saved({})];
    const f = frame({ answers: { "providers.subscription_start": started({ needsCode: false }), "providers.subscription_complete": () => turns.shift()!() } });
    await choose(f, "gpt");
    await tick();
    await tick();
    assert.equal(f.sent("subscription_complete").length, 2);
    const g = frame({ answers: { "providers.subscription_start": started(), "providers.subscription_complete": lost } });
    await choose(g, "claude");
    await enter(g, "code", "goodcode1");
    assert.equal(g.sent("subscription_start").length, 1);
    assert.doesNotMatch(g.under.innerHTML, /<input[^>]*disabled/);
    assert.ok(words(g.under).includes("Couldn\u2019t reach Vyre. Try again."));
  }
});

test("that the agent is awake is noted before the wait, so closing the app loses nothing", async () => {
  const f = frame({ answers: { "providers.subscription_start": started(), "providers.subscription_complete": saved } });
  await choose(f, "claude");
  await enter(f, "code", "goodcode1");
  assert.equal(f.seen.done.length, 0);
  assert.deepEqual(f.seen.set.at(-1), { awake: true });
});

test("a code the provider could not be asked about stays in the same sign-in, and Enter sends it again", async () => {
  const f = frame({ answers: { "providers.subscription_start": started(), "providers.subscription_complete": () => refuse("provider.network", "The provider could not be reached. Try again.") } });
  await choose(f, "claude");
  await paste(f, "code", "abcdef123");
  assert.match(f.under.innerHTML, /role="alert">The provider could not be reached\. Try again\.</);
  assert.equal(f.sent("subscription_start").length, 1);
  f.answers["providers.subscription_complete"] = saved;
  await enter(f, "code", "abcdef123");
  await tick(2000);
  assert.equal(f.seen.done.length, 1);
});

test("where the Grok tool is missing, Grok is a key to paste and no sign-in is started", async () => {
  const f = frame({ place: "my server", answers: { "providers.local_signins": () => ({ claudeCode: false, codex: false, grokSignIn: false }) } });
  await flush();
  assert.equal(words(f.floor), "Claude Sign in ChatGPT Sign in Grok Paste it Your key Paste it");
  await choose(f, "grok");
  assert.match(String(f.under.innerHTML), /placeholder="Paste your Grok key"/);
  assert.equal(f.sent("subscription_start").length, 0);
});

test("the page names the computer the person is really on, and only a Mac is told about Always Allow", async () => {
  for (const [platform, named, asks] of [["Win32", "this PC", false], ["MacIntel", "this Mac", true], ["Linux x86_64", "this Linux computer", false]] as const) {
    computer(platform);
    const f = frame({ answers: { "providers.local_signins": () => ({ claudeCode: true }) } });
    await flush();
    assert.ok(words(f.floor).includes(`Claude On ${named}`), `${platform}: ${words(f.floor)}`);
    await choose(f, "claude");
    assert.equal(words(f.under).includes("Always Allow"), asks, platform);
  }
});
