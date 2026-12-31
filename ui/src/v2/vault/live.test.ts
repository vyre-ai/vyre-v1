// live.ts over a fake capability client and the real live provider: one capability for each name, that a value is never asked for, and a refusal, never an invention, for the rest.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { maps, itemOut } from "./live.ts";
import type { Done, Holder, VItem } from "./queries.ts";

const items = [
  { id: "vit_1", name: "Anthropic API", kind: "api_key", scope: "shared", folderId: "vfo_1", fieldKeys: ["api_key"], lastUsedAt: 1700000000000, allowedHosts: ["api.anthropic.com"], allowedPaths: ["/v1/messages"], allowedMethods: ["POST", "GET"] },
  { id: "vit_2", name: "Bank login", kind: "login", scope: "mine", folderId: "vfo_2", fieldKeys: ["url", "username", "password"], rotateEveryDays: 90 },
  { id: "vit_3", name: "Old key", kind: "api_key", scope: "mine", folderId: "vfo_2", fieldKeys: ["api_key"] },
  { id: "vit_4", name: "Claude sign-in", kind: "ai_subscription", scope: "mine", folderId: "vfo_2", fieldKeys: [] },
];
function fake() {
  const calls: { cap: string; input: unknown }[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input });
      switch (cap) {
        case "vault.items.list": return { items };
        case "providers.list": return { providers: [{ id: "prv_1", name: "Claude", connection: "subscription", via: "Subscription, yours", scope: "mine", itemId: "vit_4", agentsUsing: ["agt_1"], usage: { costCents: 1400 }, capCents: 5000, state: "ok" }] };
        case "vault.health": return { items: [{ itemId: "vit_2", issues: ["rotation_due"] }] };
        case "access.principals.list": return { principals: (input as { kind: string }).kind === "agent" ? [{ id: "agt_1", name: "Mira" }] : [{ id: "usr_1", name: "Jordan" }] };
        case "access.shares_of": return { shares: [{ through: "owner", grant: { subject: { kind: "person", id: "usr_1" }, level: "manage" } }, { through: "grant", grant: { subject: { kind: "agent", id: "agt_1" }, level: "use" } }] };

        case "vault.folders.list": return { folders: [{ id: "vfo_2" }] };
        case "providers.add": return { provider: { id: "prv_9" } };
        case "vault.item.put": return { item: { id: "vit_9" } };
        default: return {};
      }
    },
  };
  return { calls, data: createLiveProvider(client, maps, createTestClock()) };
}
const ctxOf = (data: ReturnType<typeof fake>["data"]) => ({ theme: "light" as const, now: () => 0, later: () => () => {}, data, onAction: () => {}, onOpen: () => {} });

test("the items and the AI accounts are separate reads: names, hosts, rules and last use", async () => {
  const { data, calls } = fake();
  const its = (await data.get("vault.items", {})) as VItem[];
  const by = (id: string) => its.find((x) => x.id === id)!;
  assert.deepEqual(calls.at(-1), { cap: "vault.items.list", input: {} });
  assert.equal(by("vit_1").group, "shared");
  assert.deepEqual(by("vit_1").hosts, ["api.anthropic.com"]);
  assert.deepEqual(by("vit_1").allow, [{ methods: ["POST", "GET"], path: "/v1/messages" }]);
  assert.equal(by("vit_1").used, "Last used 2023-11-14");
  assert.equal(by("vit_2").kind, "login");
  assert.equal(by("vit_2").next, "Changes every 90 days");
  assert.equal(by("vit_3").hosts, undefined, "a server that does not say leaves it absent");
  assert.equal(by("vit_3").allow, undefined);
  const ai = ((await data.get("vault.providers", {})) as VItem[])[0]!;
  assert.equal(ai.id, "vit_4");
  assert.equal(ai.group, "ai");
  assert.deepEqual(ai.account, { pct: 28, right: "$14" });
  assert.deepEqual(await data.get("vault.health", {}), ["vit_2"]);
  assert.deepEqual(((await data.get("vault.people", { kind: "agent" })) as Holder[]).map((h) => h.name), ["Mira"]);
  assert.deepEqual(await data.get("vault.shares", { id: "vit_1" }), [{ kind: "agent", id: "agt_1" }]);
  assert.equal(await data.get("vault.folder", {}), "vfo_2");
  assert.equal(await data.get("vault.card", {}), null);
  assert.ok(!calls.some((c) => /reveal|inject_env|export_env|\.use$|\.fill$/.test(c.cap)), "no capability that gives a value is called");
});

test("sharing reaches vault.share at Use level, and unsharing reaches vault.unshare; a goal or a site cannot be shared with", async () => {
  const { data, calls } = fake();
  await data.act("vault.grant", { id: "vit_1", holder: "usr_1", kind: "person" });
  assert.deepEqual(calls.at(-1), { cap: "vault.share", input: { resource: { type: "vault_item", id: "vit_1" }, subject: { kind: "person", id: "usr_1" }, level: "use" } });
  await data.act("vault.revoke", { id: "vit_1", holder: "agt_1", kind: "agent" });
  assert.deepEqual(calls.at(-1), { cap: "vault.unshare", input: { resource: { type: "vault_item", id: "vit_1" }, subject: { kind: "agent", id: "agt_1" } } });
  const n = calls.length;
  await assert.rejects(() => data.act("vault.grant", { id: "vit_1", holder: "g:calls", kind: "goal" }), /not possible/);
  assert.equal(calls.length, n);
});

test("a pasted key goes to providers.add, a login and an .env to vault.item.put in the person's folder", async () => {
  const { data, calls } = fake();
  const k = "sk-" + "ant-api03-" + "Q".repeat(20);
  const r = (await data.act("vault.add.ai", { provider: "Anthropic", value: k })) as Done;
  assert.equal(r.id, "prv_9");
  assert.deepEqual(calls.find((c) => c.cap === "providers.add")!.input, { providerKey: "anthropic", connection: "api_key", apiKey: k, scope: "mine" });
  await data.act("vault.add.ai", { provider: "local", address: "localhost:11434" });
  assert.deepEqual(calls.filter((c) => c.cap === "providers.add").at(-1)!.input, { providerKey: "ollama", connection: "local_model", address: "localhost:11434", scope: "mine" });
  const l = (await data.act("vault.add.login", { site: "x", agents: [], value: "bank.example jordan@x.example", folderId: "vfo_2" })) as Done;
  assert.equal(l.id, "vit_9");
  const e = (await data.act("vault.add.env", { value: "A_KEY=one\nB_KEY=two", folderId: "vfo_2" })) as Done;
  assert.equal(e.added, 2);
  await assert.rejects(() => data.act("vault.add.login", { site: "x", agents: [], value: "p" }), /A folder for your own items is not possible/);
});

test("a login paste is never split: one secret field, whatever its shape", async () => {
  for (const paste of ["https://jo:pw9@bank.example/login", "https://bob:pa@ss@example.com/x", "https://ghp_TOKEN123:x-oauth-basic@github.com/o/r", "user:p@ss:word@host", "example.com hunter2", "user pass", "a b c", "my bank password is correct horse battery staple", "Gmail:hunter2"]) {
    const { data, calls } = fake();
    await data.act("vault.add.login", { site: "example.com", agents: [], value: paste, folderId: "vfo_2" });
    const put = calls.find((c) => c.cap === "vault.item.put")!.input as { name: string; fields: { key: string; value: string; secret: boolean }[] };
    assert.deepEqual(put.fields, [{ key: "secret", value: paste, secret: true }], paste);
    assert.ok(!put.name.includes("example"), "the name holds no part of the paste");
  }
});

test("a host the person allowed is the only extra thing stored, and it is checked again here", async () => {
  const { data, calls } = fake();
  await data.act("vault.add.login", { site: "x", agents: [], value: "https://bob:pa@ss@example.com/x", host: "example.com:8443", folderId: "vfo_2" });
  const put = calls.find((c) => c.cap === "vault.item.put")!.input as { fields: { secret: boolean }[]; allowedHosts?: string[] };
  assert.deepEqual(put.allowedHosts, ["example.com:8443"]);
  assert.deepEqual(put.fields.map((f) => f.secret), [true]);
  for (const host of ["bad host", "1.2.3.4", "example.com:99999", "a@b.com"]) {
    const n = calls.length;
    await assert.rejects(() => data.act("vault.add.login", { site: "x", agents: [], value: "p", host, folderId: "vfo_2" }), /not possible/, host);
    assert.equal(calls.length, n, host);
  }
});

test("what has no capability behind it is not mapped: refused, never invented", async () => {
  const { data, calls } = fake();
  const n = calls.length;
  for (const [a, i] of [["vault.renew", { id: "vit_2" }], ["vault.limit", { agent: "agt_1", limit: 10 }], ["vault.site", { id: "vit_2", agent: "agt_1", right: "act", place: "own" }]] as const) {
    await assert.rejects(() => data.act(a, i), /not available/, a);
  }
  assert.equal(calls.length, n);
  assert.ok(data.gaps().some((g) => g.name === "vault.renew"));
});

test("edit and export each go to their one capability, and a held export is said as held", async () => {
  const item = (x: unknown) => x as Record<string, unknown>;
  const send = (a: string, input: unknown) => (maps.act![a]!.input as (x: unknown) => unknown)(input);
  assert.deepEqual(send("vault.rename", { id: "vit_2", name: "N" }), { itemId: "vit_2", name: "N" });
  assert.deepEqual(send("vault.field.add", { id: "vit_2", field: "f", value: "v" }), { itemId: "vit_2", fieldsSet: [{ key: "f", value: "v", secret: true }] });
  assert.deepEqual(send("vault.field.remove", { id: "vit_2", field: "f" }), { itemId: "vit_2", fieldsRemove: ["f"] });
  assert.deepEqual(send("vault.export.mine", { expiresIn: "1h" }), { expiresIn: "1h" });
  assert.deepEqual(send("vault.export.item", { id: "vit_2", folderId: "vfd_1", expiresIn: "7d" }), { folderId: "vfd_1", itemIds: ["vit_2"], expiresIn: "7d" });
  assert.deepEqual(send("vault.export.stop", { id: "vex_1" }), { exportId: "vex_1" });
  assert.equal(maps.act!["vault.export.mine"]!.cap, "vault.items.export_mine");
  assert.equal(maps.act!["vault.export.item"]!.cap, "vault.export_env");
  assert.deepEqual(send("vault.export.link", {}), {});
  assert.equal(maps.act!["vault.export.link"]!.cap, "vault.exports.link");
  const out = (answer: unknown) => item((maps.act!["vault.export.mine"]!.out as (a: unknown, i: unknown) => unknown)(answer, {}));
  assert.deepEqual(out({ exportId: "vex_1", pullUrl: "u", expiresAt: 1 }), { ok: true, value: "u" });
  assert.deepEqual(out({ status: "held", taskId: "tsk_1" }), { ok: true, held: true });
  assert.equal(itemOut({ item: { folderId: "vfd_1" } }).folderId, "vfd_1");
});

test("the surface renders and works from the live provider, and shows no value", async () => {
  const { data } = fake();
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(data), view: "vault" });
  await flush();
  assert.match(el.text, /4 keys and logins\. 1 is shared, 1 is an AI account and 2 are only yours/);
  el.press("toggle", "vit_1"); await flush();
  assert.match(el.text, /May be used for POST or GET \/v1\/messages/);
  assert.match(el.text, /Only reaches api\.anthropic\.com/);
  assert.match(el.text, /Mira Agent/);
  el.press("renew", "vit_2"); await flush();
  assert.match(el.text, /This does not work here\./);
  assert.match(el.text, /Due for a change/);
  assert.ok(!el.innerHTML.includes("generated-password"));
});

test("a Space with no principals still draws; nothing is invented", async () => {
  const calls: string[] = [];
  const client: LiveClient = { async call(cap) { calls.push(cap); return cap === "vault.items.list" ? { items: [] } : {}; } };
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(createLiveProvider(client, maps, createTestClock())), view: "vault" });
  await flush();
  assert.match(el.text, /Nothing here yet\./);
});

test("Generate one is asked of the Vault: the login is saved with generate, and the page never holds a password", async () => {
  const { data, calls } = fake();
  await data.act("vault.add.login", { site: "x", agents: [], value: "bank.example jordan", generated: true, folderId: "vfo_2" });
  const put = calls.find((c) => c.cap === "vault.item.put")!.input as { generate?: { length: number; symbols: boolean }; fields: { key: string }[] };
  assert.deepEqual(put.generate, { length: 20, symbols: true });
  assert.deepEqual(put.fields.map((f) => f.key), ["secret"]);
  assert.ok(!calls.some((c) => c.cap === "vault.generate"), "no capability that returns a made password is called");
  await data.act("vault.add.login", { site: "x", agents: [], value: "p", generated: false, folderId: "vfo_2" });
  assert.equal((calls.filter((c) => c.cap === "vault.item.put").at(-1)!.input as { generate?: unknown }).generate, undefined);
});

test("a key for the whole company goes to providers.space_key.set, and Gemini is sent as Google", async () => {
  const { data, calls } = fake();
  const k = "AIza" + "Q".repeat(20);
  await data.act("vault.add.ai-everyone", { provider: "Gemini", value: k });
  assert.deepEqual(calls.find((c) => c.cap === "providers.space_key.set")!.input, { providerKey: "google", apiKey: k });
});

test("an opened key shows its ending and where it is used, and pressing one opens it", async () => {
  const calls: { cap: string; input: unknown }[] = [], opened: unknown[] = [];
  const base = fake();
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input });
      if (cap !== "vault.item.get") return { items: cap === "vault.items.list" ? items : [] };
      return {
        may: { reveal: true, change: true, delete: false }, fields: [{ key: "api_key", secret: true }], hint: "sk_live_••••58fd",
        uses: [{ id: "aut_1", name: "Invoices", kind: "automation" }, { id: "sit_1", name: "Website", kind: "site" }],
      };
    },
  };
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(base.data), data: createLiveProvider(client, maps, createTestClock()), view: "vault", onOpen: (t) => { opened.push(t); } });
  await flush();
  el.press("toggle", "vit_1"); await flush();
  assert.deepEqual(calls.filter((c) => c.cap === "vault.item.get").map((c) => c.input), [{ itemId: "vit_1", details: true }]);
  assert.match(el.text, /sk_live_••••58fd/);
  assert.match(el.text, /Where it is used Invoices and Website/);
  el.pressData({ a: "useopen", id: "vit_1", u: "aut_1" }); await flush();
  el.pressData({ a: "useopen", id: "vit_1", u: "sit_1" }); await flush();
  assert.deepEqual(opened, [{ kind: "loop", id: "aut_1" }, { kind: "site", id: "sit_1" }]);
});

test("an AI account whose saved address carried a key asks for the address and key again, and no other account does", async () => {
  const account = (n: number, keyInAddress?: true) => ({ id: `prv_${n}`, name: `Model ${n}`, connection: "local_model", via: "On this computer", scope: "mine", itemId: `vit_ai${n}`, agentsUsing: [], usage: { costCents: 0 }, state: "ok", ...(keyInAddress ? { keyInAddress } : {}) });
  const client: LiveClient = { async call(cap) { return cap === "providers.list" ? { providers: [account(1, true), account(2)] } : cap === "vault.items.list" ? { items: [] } : {}; } };
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(createLiveProvider(client, maps, createTestClock())), view: "vault" });
  await flush();
  const row = (id: string) => el.innerHTML.split('data-row="').find((part) => part.startsWith(`${id}"`))!;
  assert.match(row("vit_ai1"), /enter the address and key again/);
  assert.doesNotMatch(row("vit_ai2"), /address and key/);
});

test("keys left by removed AI accounts are shown, and wiped only after the second press, with the ids that were shown", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input });
      return cap === "vault.leftover_keys.list" ? { keys: [{ itemId: "vit_old1", name: "Old Claude", removedAt: 1 }] } : cap === "vault.items.list" ? { items: [] } : {};
    },
  };
  const el = new FakeEl();
  mount(el as unknown as HTMLElement, { ...ctxOf(createLiveProvider(client, maps, createTestClock())), view: "vault" });
  await flush();
  const wipes = () => calls.filter((c) => c.cap === "vault.leftover_keys.wipe").map((c) => c.input);
  assert.match(el.text, /Old Claude/);
  el.pressData({ a: "leftyes" }); await flush();
  el.pressData({ a: "leftask" }); await flush();
  assert.deepEqual(wipes(), []);
  el.pressData({ a: "leftyes" }); await flush();
  assert.deepEqual(wipes().map((i) => (i as { itemIds: string[] }).itemIds), [["vit_old1"]]);
});
