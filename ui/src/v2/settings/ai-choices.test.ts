// AI choices on AI accounts: the models a new chat starts on, the rules for which AI may be used and what each may see, and a person's own AI switches. The server is a small stub here.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { click, fakeCtx, fakeEl, flush, pressables, type, words } from "./test-dom.ts";
import type { FakeEl } from "./test-dom.ts";
import { makeSysLoad } from "./sys-sample.ts";
import { DataError } from "../provider/types.ts";

interface Policy { allowedAccounts: "any" | "company"; allowedModels: string[]; allowedProviders: string[]; labelProviders: Record<string, string[]>; hops: number }
interface Set { a: string; input: Record<string, unknown> }
interface Opts {
  team?: boolean;
  perms?: string[];
  policy?: Partial<Policy>;
  accounts?: Record<string, unknown>[];
  talk?: Record<string, unknown>;
  refuse?: string;
  /** The server takes the save and keeps the old rules. */
  forget?: boolean;
}

const acct = (ref: string, driver: string, more: Record<string, unknown> = {}) => ({ ref, driver, kind: "api_key", title: ref, mine: true, status: "ready", ...more });

async function open(o: Opts = {}) {
  const el = fakeEl();
  const team = o.team !== false;
  const server = {
    defaults: { provider: "claude", model: "opus", fallback: [{ provider: "codex", model: "gpt" }] } as Record<string, unknown>,
    lastPick: {} as Record<string, unknown>,
    policy: { allowedAccounts: "any", allowedModels: [], allowedProviders: [], labelProviders: {}, hops: 0, ...o.policy } as Policy,
    accounts: o.accounts ?? [
      acct("a1", "claude", { name: "Work Claude" }),
      acct("shared", "claude", { name: "Company Claude", mine: false, providerId: "p1", keepsNothing: false }),
      acct("o1", "codex", { name: "First" }),
      acct("o2", "codex", { name: "Second" }),
    ],
    prefs: { "engine.local_runs": true, "chat.agent_tabs": true, "notes.offers": true } as Record<string, boolean>,
    talk: o.talk,
    space: { "engine.small_model": "", "engine.free_time": 5 } as Record<string, unknown>,
  };
  const models = () => ({ models: [
    { provider: "claude", model: "opus", title: "Opus", driver: "claude", allowed: true },
    { provider: "claude", model: "haiku", title: "Haiku", driver: "claude", allowed: true },
    { provider: "codex", model: "gpt", title: "GPT", driver: "codex", allowed: true },
    { provider: "codex", model: "old", title: "Old one", driver: "codex", allowed: false },
  ] });
  const usage: unknown[] = [];
  const k = fakeCtx({
    "sys.load": makeSysLoad(),
    "session.space": { kind: team ? "team" : "person" },
    "session.me": { id: "u1", name: "Test Person" },
    "settings.whoami": { roles: ["admin"], permissions: o.perms ?? ["console.access", "ai.models"] },
    "sys.talk": o.talk ? () => server.talk : undefined,
    "ai.defaults": () => structuredClone(server.defaults),
    "ai.last-pick": () => structuredClone(server.lastPick),
    "ai.models": models,
    "ai.accounts": () => ({ accounts: structuredClone(server.accounts) }),
    "ai.providers": { providers: [
      { driver: "claude", kind: "api", title: "Claude", connected: true, allowed: true },
      { driver: "codex", kind: "api", title: "Codex", connected: true, allowed: true },
    ] },
    "ai.policy": () => structuredClone(server.policy),
    "ai.space-row": (input: unknown) => ({ row: { value: server.space[(input as { key: string }).key] } }),
    "ai.prefs": () => ({ rows: Object.entries(server.prefs).map(([key, value]) => ({ key, value })) }),
    "ai.usage": (input: unknown) => {
      usage.push(input);
      return { rows: [{ key: "opus", title: "Opus", totals: { turns: 12, tokensIn: 30_000, tokensOut: 4_000, costMicros: 1_250_000 } }] };
    },
  }, { view: "ai", start: ["still"] });
  k.ctx.data.act = async (a, input) => {
    const sent = (input ?? {}) as Record<string, unknown>;
    k.acts.push({ a, input: sent });
    if (o.refuse) throw new DataError(o.refuse);
    if (o.forget) return undefined as never;
    if (a === "ai.defaults-set") Object.assign(server.defaults, sent);
    if (a === "ai.policy-set") Object.assign(server.policy, sent);
    if (a === "ai.space-set") server.space[sent.key as string] = sent.value;
    if (a === "ai.pref-set") server.prefs[sent.key as string] = sent.value as boolean;
    if (a === "ai.keeps") for (const x of server.accounts) if (x.providerId === sent.providerId) x.keepsNothing = sent.keepsNothing;
    if (a === "sys.talk-set") server.talk = { ...server.talk, ...sent };
    if (a === "sys.talk-remove") server.talk = { ...server.talk, source: "none", on: false };
    return undefined as never;
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush(); await flush();
  // the choices sit behind Show more on this page
  if (find(el, "aimore")) await hit(el, "aimore");
  const acts = () => k.acts.filter((x) => /^(ai\.|sys\.talk-)/.test(x.a)) as Set[];
  return { el, acts, server, usage };
}

const settle = async () => { await flush(); await flush(); await flush(); };
const find = (el: FakeEl, a: string, v?: string) => pressables(el).find((b) => b.dataset.a === a && (v === undefined || b.dataset.v === v));
async function hit(el: FakeEl, a: string, v?: string): Promise<void> {
  const b = find(el, a, v);
  if (!b) throw new Error(`no ${a} ${v ?? ""}; there is: ${pressables(el).map((x) => `${x.dataset.a}:${x.dataset.v ?? ""}`).join(" ")}`);
  click(el, b);
  await settle();
}
const says = (el: FakeEl, text: string) => assert.ok(words(el).includes(text), `"${text}" not in: ${words(el)}`);
const lacks = (el: FakeEl, text: string) => assert.ok(!words(el).includes(text), `"${text}" is on the page`);

test("the model a new chat starts on is shown, and picking another saves it", async () => {
  const { el, acts } = await open();
  says(el, "Default model Claude Opus");
  await hit(el, "ac-open", "default");
  assert.equal(find(el, "ac-default", "codex/old"), undefined, "a model that may not be used is not offered");
  await hit(el, "ac-default", "claude/haiku");
  assert.deepEqual(acts(), [{ a: "ai.defaults-set", input: { provider: "claude", model: "haiku" } }]);
  says(el, "Default model Claude Haiku");
});

test("the backup model is saved first in the list, and its account can be chosen when there are two", async () => {
  const { el, acts } = await open();
  says(el, "Backup model Codex GPT");
  says(el, "Backup account Any");
  await hit(el, "ac-open", "account");
  await hit(el, "ac-account", "o2");
  assert.deepEqual(acts()[0]!.input, { fallback: [{ provider: "codex", model: "gpt", accountRef: "o2" }] });
  says(el, "Backup account Second");
  await hit(el, "ac-open", "backup");
  await hit(el, "ac-backup", "claude/haiku");
  assert.deepEqual(acts()[1]!.input, { fallback: [{ provider: "claude", model: "haiku" }] });
  lacks(el, "Backup account");
});

test("a refused save shows the server's words and keeps the old model", async () => {
  const { el } = await open({ refuse: "That model is not allowed here." });
  await hit(el, "ac-open", "default");
  await hit(el, "ac-default", "claude/haiku");
  says(el, "That model is not allowed here.");
  says(el, "Default model Claude Opus");
});

test("the Space rules show only to someone who may change them", async () => {
  for (const o of [{ team: false }, { perms: ["console.access"] }, { perms: ["ai.models"] }]) {
    const { el } = await open(o);
    says(el, "Default model");
    lacks(el, "Which AI may be used");
    lacks(el, "What each AI may see");
  }
  const { el } = await open();
  says(el, "Which AI may be used");
  says(el, "What each AI may see");
});

test("allowing only some providers and models saves both lists and reads them back", async () => {
  const { el, acts, server } = await open({ policy: { allowedModels: ["gone-model"] } });
  says(el, "All providers");
  await hit(el, "ac-open", "allow:providers");
  await hit(el, "ac-only", "providers");
  await hit(el, "ac-save", "providers");
  says(el, "Choose at least one, or allow all.");
  assert.equal(acts().length, 0);
  await hit(el, "ac-prov", "claude");
  await hit(el, "ac-save", "providers");
  assert.deepEqual(server.policy.allowedProviders, ["claude"]);
  says(el, "Only Claude");
  await hit(el, "ac-open", "allow:models");
  says(el, "Not available now");
  type(el, "ac-find", "hai");
  assert.equal(find(el, "ac-model", "opus"), undefined, "the search narrows the list");
  await hit(el, "ac-model", "haiku");
  await hit(el, "ac-save", "models");
  assert.deepEqual(server.policy.allowedModels, ["gone-model", "haiku"]);
  await hit(el, "ac-open", "allow:models");
  await hit(el, "ac-all", "models");
  await hit(el, "ac-save", "models");
  assert.deepEqual(server.policy.allowedModels, []);
  says(el, "All models");
});

test("a rule the server did not keep is said, not shown as saved", async () => {
  const { el } = await open({ forget: true, policy: { labelProviders: { restricted: [] } } });
  await hit(el, "ac-open", "see:claude");
  await hit(el, "ac-tick", "claude:confidential");
  says(el, "The change did not save. Try again.");
  says(el, "Claude Everything except Restricted");
});

test("what each AI may see reads as a sentence, and a tick saves it", async () => {
  const { el, server } = await open({ policy: { labelProviders: { restricted: [] } } });
  says(el, "Claude Everything except Restricted");
  await hit(el, "ac-open", "see:claude");
  await hit(el, "ac-tick", "claude:confidential");
  assert.deepEqual(server.policy.labelProviders, { restricted: [], confidential: ["codex"] });
  says(el, "Claude Only Public, Internal");
  await hit(el, "ac-tick", "claude:confidential");
  assert.deepEqual(server.policy.labelProviders, { restricted: [] });
});

test("Restricted stays shut until one of the accounts keeps nothing, and turning that off shuts it first", async () => {
  const { el, acts, server } = await open({ policy: { labelProviders: { restricted: [] } } });
  await hit(el, "ac-open", "see:claude");
  says(el, "Only accounts that keep nothing");
  assert.match(el.innerHTML, /data-a="ac-tick" data-v="claude:restricted"[^>]*disabled/);
  await hit(el, "ac-tick", "claude:restricted");
  assert.equal(acts().length, 0);
  await hit(el, "ac-keeps", "shared");
  assert.deepEqual(acts()[0], { a: "ai.keeps", input: { providerId: "p1", keepsNothing: true } });
  await hit(el, "ac-tick", "claude:restricted");
  assert.deepEqual(server.policy.labelProviders.restricted, ["claude"]);
  await hit(el, "ac-keeps", "shared");
  assert.deepEqual(acts().slice(2).map((x) => x.a), ["ai.policy-set", "ai.keeps"]);
  assert.deepEqual(server.policy.labelProviders.restricted, []);
});

test("a person's own AI switches save one row each, and the computer one is only for a team", async () => {
  const { el, acts } = await open();
  says(el, "Run my private chats on this computer");
  await hit(el, "ac-pref", "chat.agent_tabs");
  assert.deepEqual(acts(), [{ a: "ai.pref-set", input: { key: "chat.agent_tabs", value: false } }]);
  assert.match(el.innerHTML, /aria-checked="false" data-a="ac-pref" data-v="chat.agent_tabs"/);
  const own = await open({ team: false });
  says(own.el, "Offer to save useful things from chats as notes");
  lacks(own.el, "Run my private chats on this computer");
});

test("this month shows the person's own use by model", async () => {
  const { el, usage } = await open();
  says(el, "You and your agents this month");
  says(el, "12 replies, 34k tokens");
  says(el, "$1.25");
  const asked = usage[0] as { by: string; personId: string; from: number };
  assert.equal(asked.by, "model");
  assert.equal(asked.personId, "u1");
  assert.equal(new Date(asked.from).getDate(), 1);
});

test("Talk can be turned off, given a language and a model, and your own key removed", async () => {
  const talk = { on: true, provider: "elevenlabs", source: "own", spaceOn: false, mayManage: false, language: "en", model: "m1",
    providers: [{ key: "elevenlabs", languages: [{ id: "en", label: "English" }, { id: "fr", label: "French" }], models: [{ id: "m1", label: "Fast" }, { id: "m2", label: "Careful" }] }] };
  const { el, acts } = await open({ talk });
  await hit(el, "voiceopen", "language");
  await hit(el, "voiceset", "language:fr");
  await hit(el, "voiceopen", "model");
  await hit(el, "voiceset", "model:m2");
  await hit(el, "voiceon");
  await hit(el, "voicedrop");
  says(el, "Remove your key?");
  await hit(el, "voicedropyes");
  assert.deepEqual(acts().map((a) => [a.a, a.input]), [
    ["sys.talk-set", { language: "fr" }], ["sys.talk-set", { model: "m2" }], ["sys.talk-set", { on: false }], ["sys.talk-remove", {}],
  ]);
  says(el, "Talk is off");
});

test("the AI part of Settings leads to AI accounts, not to an older page", async () => {
  const el = fakeEl();
  const k = fakeCtx({}, { view: "settings", start: ["still", "page=ai"] });
  (k.ctx as { older?: unknown }).older = () => "computer";
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  await hit(el, "aimore");
  says(el, "All accounts");
  lacks(el, "on a computer");
});

test("the sorting model and the free time are shown to whoever may change Space settings, and each pick is saved", async () => {
  lacks((await open()).el, "Model for sorting and watching");
  const { el, acts } = await open({ perms: ["console.access", "ai.models", "policy.manage"] });
  says(el, "Model for sorting and watching The cheapest one the paying account has.");
  says(el, "Free time for agents 5% of what their own work used");
  await hit(el, "ac-open", "work:model");
  assert.equal(find(el, "ac-small", "old"), undefined, "a model that may not be used is not offered");
  await hit(el, "ac-small", "haiku");
  says(el, "Model for sorting and watching Haiku.");
  await hit(el, "ac-open", "work:time");
  await hit(el, "ac-free", "0");
  says(el, "Free time for agents None.");
  assert.deepEqual(acts(), [
    { a: "ai.space-set", input: { key: "engine.small_model", value: "haiku" } },
    { a: "ai.space-set", input: { key: "engine.free_time", value: 0 } },
  ]);
});
