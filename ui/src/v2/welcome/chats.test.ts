// Step 6, chats: what a person sees and what gets sent. A fake frame stands in; the finder and the server answer from a table.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, press, pressables, words, type FakeEl } from "../start/test-dom.ts";
import { chatsStep, newestBrought, NEWEST } from "./chats.ts";
import type { StepCtx } from "./types.ts";

type Source = { provider: string; sessionId: string; sessionKey: string; updatedAt: string };
const src = (provider: string, i: number): Source => ({ provider, sessionId: `s${i}`, sessionKey: `${provider}:${i}`, updatedAt: String(1_700_000_000_000 + i * 60_000) });
const many = (provider: string, n: number): Source[] => Array.from({ length: n }, (_, i) => src(provider, i));

function frame(o: { sources?: Source[]; fails?: boolean; finder?: null; unreadable?: string; blocked?: string[]; company?: boolean; memory?: string[]; known?: boolean; accounts?: { provider: string; kind: string; usable: boolean }[] } = {}) {
  const floor = fakeEl(), under = fakeEl();
  const seen = { done: [] as unknown[], later: 0, head: "", imports: [] as { sourceKey: string; provider: string }[], timers: [] as (() => void)[] };
  let looks = 0;
  const stop = new AbortController();
  const finder = {
    now: () => 1_800_000_000_000,
    unreadable: async () => { if (!o.blocked) throw new Error("an older app has no such question"); return o.blocked; },
    discover: async () => { if (o.fails && !looks++) throw new Error("no"); return o.sources ?? []; },
    preview: async (s: Source) => {
      if (s.sessionKey === o.unreadable) throw new Error("no");
      return { sourceSessionId: s.sessionId, startedAt: 1, messages: [{ sourceMessageId: "m", role: "user", text: "hello", at: 1 }] };
    },
  };
  const c = {
    floor, under, signal: stop.signal, facts: { how: "new", name: "Maya Chen", agent: { name: "Juno" }, ...(o.known ? { known: true } : {}) },
    env: { chats: o.finder === null ? null : finder },
    head: (t: string, soft = "") => { seen.head = `${t} ${soft}`.trim(); },
    who: () => undefined, after: (_ms: number, fn: () => void) => { seen.timers.push(fn); },
    call: async (cap: string, input: never) => {
      if (cap === "sessions.list") return o.company ? { sessions: [], personalOnly: true } : { sessions: [] };
      if (cap === "engine.models_catalog") return { accounts: o.accounts ?? [] };
      if (cap === "memory.profile.get") return { public: [], private: (o.memory ?? []).map((text, i) => ({ factId: `f${i}`, text })) };
      assert.equal(cap, "sessions.import");
      seen.imports.push(input);
      return {};
    },
    done: (p?: unknown) => { seen.done.push(p); }, later: () => { seen.later++; }, back: () => undefined,
  } as unknown as StepCtx;
  chatsStep.open(c);
  return { floor, under, seen, stop };
}
const settle = async () => { for (let i = 0; i < 1200; i++) await flush(); };
const go = (el: FakeEl) => pressables(el).find((b) => b.dataset["a"] === "bring")!;

test("each app with chats is a pressed tile with its count, and the button says which AI reads how many", async () => {
  const f = frame({ sources: [...many("claude", 100), ...many("codex", 1)], accounts: [{ provider: "claude-code", kind: "subscription", usable: true }] });
  await flush();
  assert.equal(f.seen.head, "Hi Maya, I’m Juno. Is this the AI you use today?");
  assert.equal(words(f.floor), "Claude Code 100 chats Codex 1 chat");
  assert.match(words(f.under), /^Claude reads how the newest 80 began, once\. Chats between agents stay out\. Bring 101 chats/);
  assert.match(f.under.innerHTML, /Cowork<span>Not on this computer/);
});

test("a tile pressed off is left out, and with none left there is nothing to bring", async () => {
  const f = frame({ sources: [...many("claude", 3), ...many("codex", 2)] });
  await flush();
  press(f.floor, "Codex2 chats");
  assert.match(words(f.under), /Your AI reads how the newest 3 began.*Bring 3 chats/);
  press(f.floor, "Claude Code3 chats");
  assert.equal(go(f.under).textContent, "Nothing picked");
  press(f.under, "bring");
  assert.equal(f.seen.imports.length, 0);
});

test("one press brings the chosen chats in, newest first, under the name the server keeps", async () => {
  const f = frame({ sources: [...many("claude", 2), ...many("codex", 1)] });
  await flush();
  press(f.floor, "Codex1 chat");
  press(f.under, "bring");
  press(f.under, "bring");
  assert.deepEqual(await newestBrought(), { brought: 2, failed: 0 });
  assert.deepEqual(f.seen.imports.map((i) => [i.provider, i.sourceKey]), [["claude_code", "claude:1"], ["claude_code", "claude:0"]]);
  f.seen.timers.forEach((t) => t());
  assert.deepEqual(f.seen.done, [{ apps: ["Claude Code"] }]);
});

test("the next page is told when the newest are in, and the rest keep coming after the person has left", async () => {
  const f = frame({ sources: many("claude", NEWEST + 5), unreadable: "claude:84" });
  await flush();
  press(f.under, "bring");
  f.stop.abort();
  const first = await newestBrought();
  assert.deepEqual(first, { brought: NEWEST - 1, failed: 1 });
  await settle();
  assert.equal(f.seen.imports.length, NEWEST + 4);
});

test("with no chats, or with None of these, the person says what they do", async () => {
  const f = frame({ sources: [] });
  await flush();
  assert.equal(f.seen.head, "What do you do?");
  assert.equal(f.floor.innerHTML, "");
  const g = frame({ sources: many("claude", 1) });
  await flush();
  press(g.under, "None of these");
  await flush();
  assert.equal(g.seen.head, "What do you do?");
  const input = pressables(g.under).find((b) => b.tag === "input")!;
  for (const fn of g.under._l["input"]!) fn({ target: { dataset: input.dataset, value: ' I run a "studio" ' } });
  press(g.under, "send");
  assert.deepEqual(g.seen.done, [{ apps: [], about: 'I run a "studio"' }]);
});

test("a look that fails can be tried again or left for later, and a phone or a browser is only asked what they do", async () => {
  const f = frame({ sources: many("claude", 1), fails: true });
  await flush();
  assert.match(words(f.under), /could not be read/);
  press(f.under, "Later");
  assert.equal(f.seen.later, 1);
  press(f.under, "Try again");
  await flush();
  assert.match(words(f.under), /Bring 1 chat/);
  const phone = frame({ finder: null });
  await flush();
  assert.equal(phone.seen.head, "What do you do?");
  assert.deepEqual(phone.seen.done, []);
});

test("an app whose chats can not be read is named in one sentence, with other chats and with none", async () => {
  const f = frame({ sources: many("claude", 1), blocked: ["codex"] });
  await flush();
  assert.match(words(f.under), /The chats of Codex could not be read\./);
  assert.match(words(f.under), /Bring 1 chat/);
  const g = frame({ sources: [], blocked: ["codex", "grok"] });
  await flush();
  assert.match(words(g.under), /The chats of Codex and Grok could not be read\./);
  const h = frame({ sources: many("claude", 1) });
  await flush();
  assert.doesNotMatch(words(h.under), /could not be read/);
});

test("with two accounts the page names the one the server will use: a subscription before a key", async () => {
  const key = { provider: "anthropic", kind: "api_key", usable: true };
  const sub = { provider: "codex", kind: "subscription", usable: true };
  const named = async (...accounts: (typeof key)[]) => { const f = frame({ sources: many("claude", 1), accounts }); await flush(); return words(f.under).split(" reads ")[0]; };
  assert.equal(await named(key, sub), "ChatGPT");
  assert.equal(await named(key, { ...sub, usable: false }), "Claude");
  assert.equal(await named({ ...key, provider: "openrouter" }), "Your AI");
});

test("in a company no chats are offered or read, only what the person does", async () => {
  const f = frame({ sources: many("claude", 3), company: true });
  await flush();
  assert.equal(f.seen.head, "What do you do?");
  assert.equal(f.floor.innerHTML, "");
  assert.doesNotMatch(words(f.under), /Bring/);
});

test("somebody whose Memory already says what they do is not asked again, and can still ask for the question", async () => {
  for (const o of [{ finder: null }, { sources: many("claude", 3), company: true }] as const) {
    const f = frame({ ...o, memory: ["I run a studio."] } as Parameters<typeof frame>[0]);
    await flush();
    assert.deepEqual(f.seen.done, [{ apps: [], about: "", known: true }]);
    assert.notEqual(f.seen.head, "What do you do?");
  }
  const back = frame({ finder: null, memory: ["I run a studio."], known: true });
  await flush();
  assert.equal(back.seen.head, "What do you do?");
  assert.deepEqual(back.seen.done, []);
});
