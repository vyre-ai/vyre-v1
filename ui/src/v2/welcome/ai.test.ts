// The AI account, as the welcome step shows it: what a person sees and what gets sent. A fake frame stands in; the server answers from a table; timers are moved by hand.
// The sign-in itself is ui/src/v2/aisignin, which Settings, AI accounts uses too.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, words, type FakeEl } from "../start/test-dom.ts";
import { aiStep } from "./ai.ts";
import type { StepCtx } from "./types.ts";

test.beforeEach(() => { mock.timers.enable({ apis: ["setTimeout"] }); });
test.afterEach(() => { mock.timers.reset(); });

type Answer = (input: Record<string, unknown>) => unknown;
const LINK = "https://claude.ai/oauth/authorize?x=1";
const KEY = "sk-ant-api03-SECRETSECRET";
const refuse = (code: string, message = code): never => { throw Object.assign(new Error(message), { code }); };
const started: Answer = () => ({ flowId: "f1", url: LINK, needsCode: true, instruction: "" });
const saved: Answer = () => ({ provider: { id: "p1" } });

function frame(o: { answers?: Record<string, Answer>; facts?: Record<string, unknown>; noCall?: boolean } = {}) {
  const floor = fakeEl(), under = fakeEl();
  const seen = { done: [] as unknown[], later: 0, set: [] as unknown[], calls: [] as [string, Record<string, unknown>][], head: "", who: [] as string[] };
  const answers: Record<string, Answer> = { "providers.local_signins": () => ({ claudeCode: false, codex: false }), "providers.subscription_start": started, ...o.answers };
  const stop = new AbortController();
  const c = {
    floor, under, facts: { how: "new", name: "Maya", agent: { name: "Juno" }, ...o.facts }, signal: stop.signal,
    env: { place: "my server" },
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
const thing = (data: Record<string, string>) => { const t = { dataset: data, textContent: "", closest: () => t }; return t; };
const choose = async (f: F, k: string) => { fire(f.floor, "click", thing({ si: "provider", k })); await flush(); };
const press = async (f: F, si: string) => { fire(f.under, "click", thing({ si })); await flush(); };
const paste = async (f: F, k: string, value: string) => { fire(f.under, "input", { dataset: { k }, value }, { inputType: "insertFromPaste" }); await flush(); };
const enter = async (f: F, k: string, value: string) => { fire(f.under, "keydown", { dataset: { k }, value }, { key: "Enter" }); await flush(); };
const tick = async (ms = 3000) => { mock.timers.tick(ms); await flush(); };

test("the assistant is asleep, and the first four providers and More show at once", async () => {
  const f = frame();
  assert.equal(f.seen.head, "Juno is asleep. It needs an AI to think with.");
  assert.equal(words(f.floor), "Claude Sign in ChatGPT With a key Gemini With a key Grok With a key More Four others");
  assert.equal(words(f.under), "A Claude plan works here. ChatGPT, Gemini and Grok need a key. Later");
});

test("a company is told to use a key, not a plan of one person", async () => {
  const f = frame({ facts: { agent: { id: "a1", name: "Juno" }, company: { name: "Acme" } } });
  assert.equal(words(f.under), "Use a key your company pays for. Later");
});

test("More shows the other four, and Back returns to the first", async () => {
  const f = frame();
  await choose(f, "more");
  assert.equal(words(f.floor), "OpenRouter With a key Ollama On your server LM Studio On your server Your key Paste it");
  await press(f, "less");
  assert.ok(words(f.floor).startsWith("Claude"));
});

test("already awake goes on, no server means later, and Later is later", async () => {
  const a = frame({ facts: { awake: true } });
  assert.deepEqual(a.seen.done, [{ awake: true }]);
  assert.equal(a.seen.calls.length, 0);
  assert.equal(frame({ noCall: true }).seen.later, 1);
  const b = frame();
  fire(b.under, "click", thing({ a: "later" }));
  assert.equal(b.seen.later, 1);
});

test("Claude: open their page, paste the code, awake", async () => {
  const f = frame({ answers: { "providers.subscription_complete": saved } });
  await flush();
  await choose(f, "claude");
  assert.equal(words(f.under), "Open Claude You sign in on Claude\u2019s own page. It gives you a code. Back Later");
  assert.ok(f.under.innerHTML.includes(`href="${LINK}"`));
  await press(f, "open");
  await tick(0);
  assert.ok(words(f.under).startsWith("Paste the code"));
  await paste(f, "code", "abc123#state");
  assert.deepEqual(f.sent("subscription_complete"), [{ flowId: "f1", code: "abc123#state" }]);
  assert.equal(f.seen.head, "Juno is awake.");
  await tick(2000);
  assert.deepEqual(f.seen.done, [{ awake: true }]);
});

test("a Claude sign-in found where Vyre runs is one press, and Another account signs in", async () => {
  const f = frame({ answers: { "providers.local_signins": () => ({ claudeCode: true }), "providers.subscription_complete": saved } });
  await flush();
  await choose(f, "claude");
  assert.ok(words(f.under).startsWith("Use Claude"));
  assert.equal(f.sent("subscription_start").length, 0);
  await press(f, "go");
  assert.equal(f.sent("subscription_start")[0]!.local, true);
  assert.equal(f.seen.head, "Juno is awake.");

  const g = frame({ answers: { "providers.local_signins": () => ({ claudeCode: true }) } });
  await flush();
  await choose(g, "claude");
  await press(g, "another");
  assert.equal(g.sent("subscription_start")[0]!.local, undefined);
  assert.ok(words(g.under).startsWith("Open Claude"));
});

test("a company never signs in with a person's Claude plan: a key, kept for the company", async () => {
  const f = frame({ facts: { company: "Harbor" }, answers: { "providers.local_signins": () => ({ claudeCode: true }), "providers.space_key.set": () => ({}) } });
  await flush();
  await choose(f, "claude");
  assert.ok(words(f.under).includes("A Claude plan is for one person. A key works for everybody."));
  assert.ok(f.under.innerHTML.includes("console.anthropic.com/settings/keys"));
  await paste(f, "key", KEY);
  assert.equal(f.sent("subscription_start").length, 0);
  assert.equal(f.sent("space_key.set")[0]!.providerKey, "anthropic");
  assert.equal(f.sent("add").length, 0);
  assert.equal(f.seen.head, "Juno is awake.");
});

test("a ChatGPT, Gemini or Grok account is a key from that maker, and no plan sign-in is started", async () => {
  for (const [k, key, providerKey, maker] of [["gpt", "sk-proj-SECRETSECRET", "openai", "OpenAI"], ["gemini", "AIzaSECRETSECRET", "google", "Google"], ["grok", "xai-SECRETSECRET", "xai", "xAI"]] as const) {
    const f = frame({ answers: { "providers.add": saved } });
    await flush();
    await choose(f, k);
    assert.ok(words(f.under).includes(`Open ${maker}`));
    await paste(f, "key", key);
    assert.equal(f.sent("add")[0]!.providerKey, providerKey);
    assert.equal(f.sent("add")[0]!.scope, "mine");
    assert.equal(f.sent("subscription_start").length, 0);
    assert.equal(f.seen.head, "Juno is awake.");
  }
});

test("a key from another maker is not sent, and is offered to the right one", async () => {
  const f = frame();
  await choose(f, "gpt");
  await paste(f, "key", KEY);
  assert.equal(f.sent("add").length, 0);
  assert.ok(words(f.under).includes("That is a key from Anthropic, not OpenAI. Use it for Claude"));
  assert.ok(!f.under.innerHTML.includes("SECRET"));
});

test("a refused key is never shown, and the server's words about it are not repeated", async () => {
  const f = frame({ answers: { "providers.add": () => refuse("provider.auth_failed", `bad ${KEY}`) } });
  await choose(f, "claude");
  await choose(f, "more");
  await choose(f, "key");
  await enter(f, "key", KEY);
  assert.ok(words(f.under).includes("Anthropic did not accept that key."));
  assert.ok(!f.under.innerHTML.includes("SECRET"));
  assert.equal(f.seen.done.length, 0);
});

test("a key Vyre does not know asks for its address", async () => {
  const f = frame({ answers: { "providers.custom_add": () => ({ provider: { id: "p9" } }), "providers.test": () => ({ ok: true }) } });
  await choose(f, "more");
  await choose(f, "key");
  await enter(f, "key", "abcdef-unknown-key");
  assert.ok(words(f.under).includes("Vyre does not know this kind of key."));
  assert.equal(f.sent("custom_add").length, 0);
});

test("a model on the server that does not answer is taken out again and not called connected", async () => {
  const f = frame({ answers: { "providers.add": saved, "providers.test": () => ({ ok: false }), "providers.remove": () => ({}) } });
  await choose(f, "more");
  await choose(f, "ollama");
  await press(f, "go");
  assert.equal(f.sent("add")[0]!.address, "http://localhost:11434");
  assert.deepEqual(f.sent("remove"), [{ providerId: "p1" }]);
  assert.ok(words(f.under).includes("Ollama isn\u2019t answering on your server."));
  assert.ok(words(f.under).includes("Look again"));
  assert.equal(f.seen.done.length, 0);

  f.answers["providers.test"] = () => ({ ok: true });
  await press(f, "go");
  assert.equal(f.seen.head, "Juno is awake.");
});

test("an older answer is dropped after Back", async () => {
  let let_go: (v: unknown) => void = () => undefined;
  const f = frame({ answers: { "providers.subscription_start": () => new Promise((r) => { let_go = r; }) } });
  await choose(f, "claude");
  await press(f, "back");
  let_go({ flowId: "f1", url: LINK });
  await flush();
  assert.equal(words(f.under), "A Claude plan works here. ChatGPT, Gemini and Grok need a key. Later");
});

test("an address where a key goes is a model with no key: saved, tried, and taken out if nothing answers", async () => {
  const f = frame({ answers: { "providers.add": saved, "providers.test": () => ({ ok: false }), "providers.remove": () => ({}) } });
  await flush();
  await choose(f, "more");
  await choose(f, "key");
  await enter(f, "key", "http://10.0.0.5:8080");
  const sent = f.sent("add")[0]!;
  assert.equal(sent.connection, "local_model");
  assert.equal(sent.address, "http://10.0.0.5:8080");
  assert.equal(sent.apiKey, undefined);
  assert.deepEqual(f.sent("remove"), [{ providerId: "p1" }]);
  assert.ok(words(f.under).includes("Nothing answered at that address."), words(f.under));
});

/** Boxes that behave like a page's: a new drawing empties them unless what was typed is put back. */
function boxes(f: F) {
  const typed: Record<string, { value: string }> = { key: { value: "" }, address: { value: "" } };
  let html = f.under.innerHTML;
  Object.defineProperty(f.under, "innerHTML", { get: () => html, set: (v: string) => { html = v; for (const b of Object.values(typed)) b.value = ""; } });
  f.under.querySelector = (sel: string) => { const k = /data-k=(\w+)/.exec(sel)?.[1]; return k && html.includes(`data-k="${k}"`) ? typed[k] ?? null : null; };
  return typed;
}

test("a key that starts like OpenAI's but is another provider's can still be added, with its address", async () => {
  const f = frame({ answers: { "providers.add": () => refuse("provider.auth_failed"), "providers.custom_add": saved, "providers.test": () => ({ ok: true }) } });
  const typed = boxes(f);
  await choose(f, "more");
  await choose(f, "key");
  typed.key!.value = "sk-0123456789abcdef";
  await enter(f, "key", "sk-0123456789abcdef");
  assert.ok(words(f.under).includes("OpenAI did not accept that key. If it is from another provider, paste its address."));
  typed.address!.value = "https://api.deepseek.com/v1";
  await press(f, "go");
  assert.equal(f.sent("custom_add")[0]!.apiKey, "sk-0123456789abcdef");
  assert.equal(f.sent("custom_add")[0]!.baseUrl, "https://api.deepseek.com/v1");
});

test("a key under the wrong provider is saved where it belongs with one press", async () => {
  const f = frame({ answers: { "providers.add": saved } });
  const typed = boxes(f);
  await choose(f, "gpt");
  typed.key!.value = KEY;
  await paste(f, "key", KEY);
  await press(f, "take");
  assert.equal(f.sent("add")[0]!.providerKey, "anthropic");
  assert.equal(f.sent("add")[0]!.apiKey, KEY);
  assert.equal(f.sent("subscription_start").length, 0);
});

test("a mistake in the address keeps the key and the address, and another provider starts empty", async () => {
  const f = frame();
  const typed = boxes(f);
  await choose(f, "more");
  await choose(f, "key");
  await enter(f, "key", "abcdef-unknown-key");
  typed.address!.value = "http://plain.example.com";
  await press(f, "go");
  assert.ok(words(f.under).includes("The address starts with https://"));
  assert.equal(typed.key!.value, "abcdef-unknown-key");
  assert.equal(typed.address!.value, "http://plain.example.com");
  await choose(f, "openrouter");
  assert.equal(typed.key!.value, "");
});

test("a company's first key says that everyone uses it and it is billed", async () => {
  const f = frame({ facts: { company: "Lakeside" } });
  await choose(f, "gpt");
  assert.ok(words(f.under).includes("Everyone in the company will use it, and its use is billed to this key."), words(f.under));
});

test("someone who may not use a model on the server is told who can, in plain words", async () => {
  const f = frame({ answers: { "providers.add": () => refuse("provider.invalid_input", "localhost is a loopback address") } });
  await choose(f, "more");
  await choose(f, "ollama");
  await press(f, "go");
  assert.ok(words(f.under).includes("Only the owner of this Vyre can connect Ollama on your server."), words(f.under));
});

test("a typed or filled key turns Open OpenAI into Save the key, for every provider that takes one", async () => {
  for (const [k, maker] of [["gpt", "OpenAI"], ["gemini", "Google"], ["grok", "xAI"], ["openrouter", "OpenRouter"]] as const) {
    const f = frame();
    await flush();
    if (k === "openrouter") await choose(f, "more");
    await choose(f, k);
    const button = { outerHTML: "" };
    f.under.querySelector = (sel: string) => (sel === ".si-go" ? button as never : null);
    fire(f.under, "input", { dataset: { k: "key" }, value: "sk-typed" }, { inputType: "insertText" });
    assert.match(button.outerHTML, />Save the key</, maker);
    assert.equal(f.sent("add").length, 0, "typing alone sends nothing");
    fire(f.under, "input", { dataset: { k: "key" }, value: "" }, { inputType: "deleteContentBackward" });
    assert.match(button.outerHTML, new RegExp(`>Open ${maker}<`));
  }
});
