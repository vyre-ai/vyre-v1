// Step 6, chats: what a person sees and what gets sent. A fake frame stands in; the finder and the server answer from a table.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, press, pressables, type, words, type FakeEl } from "../start/test-dom.ts";
import { chatsStep, newestBrought, NEWEST } from "./chats.ts";
import type { StepCtx } from "./types.ts";

type Source = { provider: string; sessionId: string; sessionKey: string; updatedAt: string; account?: string };
const src = (provider: string, i: number): Source => ({ provider, sessionId: `s${i}`, sessionKey: `${provider}:${i}`, updatedAt: String(1_700_000_000_000 + i * 60_000) });
const many = (provider: string, n: number): Source[] => Array.from({ length: n }, (_, i) => src(provider, i));

function frame(o: { choose?: () => Promise<Blob | null>; sources?: Source[]; fails?: boolean; finder?: null; unreadable?: string; blocked?: string[]; company?: boolean; memory?: string[]; known?: boolean; folders?: unknown[]; text?: string; accounts?: { provider: string; kind: string; usable: boolean }[]; license?: string; refuses?: string } = {}) {
  const sent: string[] = [];
  const floor = fakeEl(), under = fakeEl();
  const seen = { done: [] as unknown[], later: 0, head: "", imports: [] as { sourceKey: string; provider: string }[], folders: [] as { items: { text: string }[] }[], timers: [] as (() => void)[] };
  let looks = 0;
  const stop = new AbortController();
  const finder = {
    now: () => 1_800_000_000_000,
    pause: () => new Promise<void>(() => {}), // the app is closed before anything is sent again
    unreadable: async () => { if (!o.blocked) throw new Error("an older app has no such question"); return o.blocked; },
    discover: async () => { if (o.fails && !looks++) throw new Error("no"); return o.sources ?? []; },
    ...(o.folders ? { folders: { find: async () => o.folders, read: async () => (o.text ? [{ path: "CLAUDE.md", text: o.text, cut: o.text.includes("[REDACTED]") }] : []) } } : {}),
    preview: async (s: Source) => {
      if (s.sessionKey === o.unreadable) throw new Error("no");
      return { sourceSessionId: s.sessionId, startedAt: 1, messages: [{ sourceMessageId: "m", role: "user", text: "hello", at: 1 }] };
    },
  };
  const c = {
    floor, under, signal: stop.signal, facts: { how: "new", name: "Maya Chen", agent: { name: "Juno" }, ...(o.known ? { known: true } : {}) },
    env: { chats: o.finder === null ? null : finder, ...(o.choose ? { chooseFile: o.choose } : {}) },
    now: () => 1_800_000_000_000,
    head: (t: string, soft = "") => { seen.head = `${t} ${soft}`.trim(); },
    who: () => undefined, after: (_ms: number, fn: () => void) => { seen.timers.push(fn); },
    call: async (cap: string, input: never) => {
      if (cap === "sessions.list") return o.company ? { sessions: [], personalOnly: true } : { sessions: [] };
      if (cap === "engine.models_catalog") return { accounts: o.accounts ?? [] };
      if (cap === "memory.profile.get") return { public: [], private: (o.memory ?? []).map((text, i) => ({ factId: `f${i}`, text })) };
      if (cap === "sessions.import_folder") { seen.folders.push(input); return {}; }
      if (cap === "license.status") return { state: o.license ?? "active" };
      if (cap === "license.activate") {
        if (o.refuses) throw Object.assign(new Error("no"), { sentence: o.refuses });
        sent.push((input as { code: string }).code);
        return { state: "active" };
      }
      assert.equal(cap, "sessions.import");
      seen.imports.push(input);
      return {};
    },
    done: (p?: unknown) => { seen.done.push(p); }, later: () => { seen.later++; }, back: () => undefined,
  } as unknown as StepCtx;
  chatsStep.open(c);
  return { floor, under, seen, stop, sent };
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

test("the page says what comes along from the folders, and the skills used everywhere", async () => {
  const items = [{ kind: "instructions", name: "CLAUDE.md" }, { kind: "skill", name: "ship" }];
  const f = frame({ sources: many("claude", 3), folders: [{ key: "you", kind: "you", chats: [], items }, { key: "a", kind: "project", chats: ["claude:1"], items }] });
  await flush();
  assert.match(words(f.under), /The instructions and memory in your project folder and the ones you use everywhere come along, and so do the skills you use everywhere\. You see them first\. Bring 3 chats/);
  const g = frame({ sources: many("claude", 1), folders: [{ key: "you", kind: "you", chats: [], items: [items[1]] }] });
  await flush();
  assert.match(words(g.under), /The skills you use everywhere come along\. You see them first\. Bring 1 chat/);
});

const everywhere = [{ key: "you", kind: "you", name: "you", chats: [], items: [{ key: "k", kind: "instructions", name: "CLAUDE.md" }] }];

test("the folders' words are shown before anything is sent, and a line pressed is not in what goes", async () => {
  const f = frame({ sources: many("claude", 1), folders: everywhere, text: "Key: [REDACTED]\n\nMy <b>bank</b> code\nBe short." });
  await flush();
  press(f.under, "bring");
  await flush();
  assert.equal(f.seen.head, "Have a look first. Press a line to leave it out.");
  assert.equal(f.seen.imports.length + f.seen.folders.length, 0, "nothing went yet");
  assert.match(f.under.innerHTML, /<mark>\[REDACTED\]<\/mark>/);
  assert.match(words(f.under), /cut out the passwords it knows\. It can miss one/);
  press(f.under, "My <b>bank</b> code");
  assert.match(words(f.under), /1 line stays here/);
  press(f.under, "Bring them");
  await newestBrought();
  assert.deepEqual(f.seen.folders.map((x) => x.items[0]!.text), ["Key: [REDACTED]\n\nBe short."]);
  assert.equal(f.seen.imports.length, 1);
});

test("Leave these here brings the chats alone, and every file stands open until it is pressed", async () => {
  const f = frame({ sources: many("claude", 1), folders: everywhere, text: "Be short." });
  await flush();
  press(f.under, "bring");
  await flush();
  assert.match(words(f.under), /found no passwords\. It can miss one/);
  assert.match(words(f.under), /Be short/, "a password Vyre missed is seen without a press");
  press(f.under, "fold");
  assert.doesNotMatch(words(f.under), /Be short/);
  press(f.under, "Leave these here");
  assert.deepEqual(await newestBrought(), { brought: 1, failed: 0 });
  assert.equal(f.seen.folders.length, 0);
});

test("the person leaves while the files are read: nothing is sent", async () => {
  const f = frame({ sources: many("claude", 1), folders: everywhere, text: "Be short." });
  await flush();
  press(f.under, "bring");
  f.stop.abort();
  await flush();
  assert.equal(f.seen.imports.length + f.seen.folders.length, 0);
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

// a person with two Claude accounts, each with its own chats and its own instructions
const work = many("claude", 2).map((s) => ({ ...s, sessionKey: `${s.sessionKey}w`, account: "~/.claude-work" }));
const mine = many("claude", 3).map((s) => ({ ...s, account: "~/.claude" }));
const both = [{ key: "you", kind: "you", name: "you", chats: [], items: [{ key: "m", kind: "instructions", name: "CLAUDE.md", account: "~/.claude" }, { key: "w", kind: "instructions", name: "CLAUDE.md", account: "~/.claude-work" }, { key: "x", kind: "instructions", name: "AGENTS.md" }] }];

test("two Claude accounts are one tile, and each can be left out by itself with its chats and its instructions", async () => {
  const f = frame({ sources: [...mine, ...work, ...many("codex", 1)], folders: both, text: "Be short." });
  await flush();
  assert.equal(words(f.floor), "Claude Code 5 chats Codex 1 chat");
  assert.match(words(f.under), /~\/\.claude 3 chats ~\/\.claude-work 2 chats/);
  press(f.under, "~/.claude-work2 chats");
  assert.equal(words(f.floor), "Claude Code 3 chats Codex 1 chat", "the tile counts what comes");
  assert.match(words(f.under), /Bring 4 chats/);
  press(f.under, "bring");
  await flush();
  assert.match(words(f.under), /CLAUDE\.md .*AGENTS\.md/);
  assert.doesNotMatch(words(f.under), /claude-work/);
  press(f.under, "Bring them");
  await newestBrought();
  assert.deepEqual(f.seen.folders.map((x) => (x.items as unknown as { name: string }[]).map((i) => i.name)), [["CLAUDE.md", "AGENTS.md"]]);
  assert.ok(f.seen.imports.length === 4 && f.seen.imports.every((i) => !i.sourceKey.endsWith("w")));
});

test("the usual account left out: the other one comes under a name that says whose it is", async () => {
  const f = frame({ sources: [...mine, ...work], folders: both, text: "Be short." });
  await flush();
  press(f.under, "~/.claude3 chats");
  press(f.under, "bring");
  await flush();
  press(f.under, "Bring them");
  await newestBrought();
  assert.deepEqual(f.seen.folders.map((x) => (x.items as unknown as { name: string }[]).map((i) => i.name)), [["CLAUDE (~/.claude-work).md", "AGENTS.md"]]);
  assert.deepEqual(f.seen.imports.map((i) => i.sourceKey), ["claude:1w", "claude:0w"]);
});

test("the tile turns every account off and on, and one account alone needs no choice", async () => {
  const f = frame({ sources: [...mine, ...work, ...many("codex", 1)] });
  await flush();
  press(f.under, "~/.claude-work2 chats");
  press(f.floor, "Claude Code3 chats");
  assert.match(words(f.under), /Bring 1 chat/);
  press(f.floor, "Claude Code5 chats");
  assert.match(words(f.under), /Bring 6 chats/);
  const g = frame({ sources: work });
  await flush();
  assert.doesNotMatch(words(g.under), /claude-work/);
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

test("with no license code the last look says projects wait, and the code can be entered beside it", async () => {
  const f = frame({ sources: many("claude", 3), license: "none" });
  await settle();
  press(f.under, "bring");
  await settle();
  assert.equal(f.seen.imports.length, 0, "nothing leaves before the person has seen it");
  assert.match(words(f.under), /Projects need a license code\. Your 3 chats come over now, and get their projects when you enter it\./);
  type(f.under, "code", "VYRE-AAAA-BBBB-CCCC");
  press(f.under, "activate");
  await settle();
  assert.deepEqual(f.sent, ["VYRE-AAAA-BBBB-CCCC"]);
  assert.doesNotMatch(words(f.under), /license code/);
  press(f.under, "send-all");
  await settle();
  assert.equal(f.seen.imports.length, 3);
});

test("a code that is refused says why, and the chats still come without it", async () => {
  const f = frame({ sources: many("claude", 1), license: "none", refuses: "That code was used." });
  await settle();
  press(f.under, "bring");
  await settle();
  assert.match(words(f.under), /Your chat comes over now, and gets its project when you enter it\./);
  type(f.under, "code", "VYRE-AAAA-BBBB-CCCC");
  press(f.under, "activate");
  await settle();
  assert.match(f.under.innerHTML, /That code was used\./);
  press(f.under, "send-all");
  await settle();
  assert.equal(f.seen.imports.length, 1);
});

test("the last look says how many skills and instruction files inside the chosen projects stay behind, also with nothing else to show", async () => {
  const skill = (key: string) => ({ key, kind: "skill", name: key });
  const project = (key: string, chat: string, items: unknown[], inner?: number) => ({ key, kind: "project", name: key, chats: [chat], items, ...(inner ? { inner } : {}) });
  const f = frame({ sources: many("claude", 2), folders: [project("folder:/w/a", "claude:0", [skill("x"), skill("y")], 2), project("folder:/w/b", "claude:1", [skill("z")], 1), project("folder:/w/c", "codex:7", [skill("q")], 5)] });
  await flush();
  press(f.under, "bring");
  await flush();
  assert.match(words(f.under), /3 skills saved in your projects and 3 instruction files in folders inside them stay on this computer\./);
  assert.equal(f.seen.head, "Have a look first.");
  press(f.under, "Bring the chats");
  await newestBrought();
  assert.equal(f.seen.imports.length, 2);
  assert.equal(f.seen.folders.length, 0);
  const one = frame({ sources: many("claude", 1), folders: [project("folder:/w/a", "claude:0", [skill("x")])] });
  await flush();
  press(one.under, "bring");
  await flush();
  assert.match(words(one.under), /1 skill saved in a project stays on this computer\./);
  const inside = frame({ sources: many("claude", 1), folders: [project("folder:/w/a", "claude:0", [], 1)] });
  await flush();
  press(inside.under, "bring");
  await flush();
  assert.match(words(inside.under), /1 instruction file in a folder inside a project stays on this computer\./);
});

const EXPORT_JSON = JSON.stringify([{ uuid: "c1", name: "Invoice", created_at: "2026-03-01T10:00:00Z", chat_messages: [
  { uuid: "x", sender: "human", text: "Write an invoice", created_at: "2026-03-01T10:00:00Z" },
  { uuid: "y", sender: "assistant", text: "Here it is", created_at: "2026-03-01T10:01:00Z" },
] }]);

test("where no chats can be found, the file of an export is offered, and its chats come in only after the person says so", async () => {
  const f = frame({ finder: null, choose: async () => new Blob([EXPORT_JSON]) });
  await settle();
  press(f.under, "export");
  await settle();
  assert.match(words(f.under), /1 chat from Claude\./);
  assert.equal(f.seen.imports.length, 0);
  press(f.under, "bring-export");
  await settle();
  assert.deepEqual(f.seen.imports.map((i) => i.provider), ["claude_ai"]);
});

test("a company space is not offered old chats", async () => {
  const f = frame({ finder: null, company: true, choose: async () => null });
  await settle();
  assert.doesNotMatch(f.under.innerHTML, /data-a="export"/);
});
