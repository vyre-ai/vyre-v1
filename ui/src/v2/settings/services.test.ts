// Promise: connecting a service from Settings sends a Vault handle and never a secret value, and offers only what this person may do (secrets, rights).
import test from "node:test";
import assert from "node:assert/strict";
import { makeServices, servicesMaps } from "./services.ts";
import { fakeEl, flush } from "./test-dom.ts";

const STRIPE = { key: "stripe", title: "Stripe", scope: "space", secrets: [{ name: "api_key", description: "The secret key" }] };
const DRIVE = { key: "drive", title: "Drive", scope: "person", secrets: [] };
const link = (id: string, kind: string, owner: string, state = "active") => ({ connectionId: id, connector: "stripe", title: id, owner: { kind, id: owner }, state });
const ITEMS = { items: [{ handle: "#Stripe_key", name: "Stripe key", fieldKeys: ["value"] }] };

function part(over: Record<string, unknown> = {}, out: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    "services.apps": { connectors: [STRIPE, DRIVE, { ...DRIVE, key: "google", title: "Google" }] },
    "services.list": { connections: [link("mine", "person", "per_me"), link("theirs", "person", "per_other"), link("shared", "space", "spc_1", "paused")] },
    "services.vault": ITEMS,
    "settings.whoami": { principal: { id: "per_me" } },
    ...over,
  };
  const acts: [string, unknown][] = [], reads: [string, unknown][] = [];
  const s = makeServices({
    get: async (q: string, i: unknown) => { reads.push([q, i]); const v = answers[q]; if (v instanceof Error) throw v; return v; },
    act: async (a: string, i: unknown) => { acts.push([a, i]); const v = out[a]; if (v instanceof Error) throw v; return v; },
    redraw: () => {},
    nonce: () => "n1",
    L: (t: string) => `<p>${t}</p>`,
    pw: (t: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    btn: (t: string, a: string) => `<button data-a="${a}">${t}</button>`,
    inp: (k: string, _p: string, v: string) => `<input data-in="${k}" value="${v}">`,
  });
  const el = fakeEl();
  const html = (): string => { el.innerHTML = s.html(); return el.innerHTML; };
  const go = async (name: string, id = ""): Promise<void> => { s.press(name, id); await flush(); };
  return { s, html, go, acts, reads };
}

const offers = (html: string, a: string, id: string): boolean => html.includes(`data-a="${a}" data-id="${id}"`);

test("another person's connection can be tested and nothing else; one's own and a shared one can be changed", async () => {
  const p = part();
  await p.s.load();
  const h = p.html();
  assert.ok(offers(h, "cn-test", "theirs"));
  for (const a of ["cn-pause", "cn-reconnect", "cn-remove"]) {
    assert.ok(offers(h, a, "mine"), a);
    assert.ok(!offers(h, a, "theirs"), a);
  }
  assert.ok(offers(h, "cn-resume", "shared"));
});

test("a person the server refuses the list gets no part at all", async () => {
  const p = part({ "services.apps": Object.assign(new Error("no"), { code: "permission.no_grant" }) });
  await p.s.load();
  assert.equal(p.html(), "");
});

test("connecting sends the Vault handle that was picked, for the connector's own scope", async () => {
  const p = part({}, { "services.connect": { connection: { state: "active" } } });
  await p.s.load();
  await p.go("add");
  assert.ok(!p.html().includes('data-id="google"'));
  await p.go("app", "stripe");
  await p.go("create");
  assert.equal(p.acts.length, 0, "nothing is sent before a key is chosen");
  await p.go("open", "api_key");
  await p.go("item", "sk_live_typed_by_hand");
  await p.go("item", "#Stripe_key.value");
  p.s.input("cnname", " Billing ");
  await p.go("create");
  assert.deepEqual(p.acts, [["services.connect", { connector: "stripe", title: "Billing", ownerKind: "space", secrets: { api_key: "#Stripe_key.value" }, scopes: [], idempotencyKey: "n1" }]]);
});

test("a sign-in address is offered only when it is https with nothing hidden in it", async () => {
  for (const [authUrl, shown] of [["https://example.com/a", true], ["javascript:alert(1)", false], ["https://u:p@example.com/", false]] as const) {
    const p = part({}, { "services.connect": { connection: { state: "pending" }, authUrl } });
    await p.s.load();
    await p.go("add");
    await p.go("app", "drive");
    await p.go("create");
    assert.equal(p.html().includes("<a href="), shown, authUrl);
  }
});

test("pause, resume, reconnect and remove each name the one connection; remove asks first", async () => {
  const p = part();
  await p.s.load();
  await p.go("remove", "mine");
  assert.equal(p.acts.length, 0);
  await p.go("removego", "mine");
  await p.go("pause", "mine");
  await p.go("resume", "shared");
  await p.go("reconnect", "mine");
  await p.go("test", "theirs");
  assert.deepEqual(p.acts, ["remove:mine", "pause:mine", "resume:shared", "reconnect:mine", "test:theirs"].map((x) => {
    const [verb, id] = x.split(":");
    return [`services.${verb}`, { connectionId: id }];
  }));
});

test("the calls are the older pages' own", () => {
  assert.deepEqual(Object.values(servicesMaps.get!).map((m) => m.cap), ["connectors.list", "connections.list", "vault.items.list"]);
  assert.deepEqual(Object.values(servicesMaps.act!).map((m) => m.cap), ["create", "test", "pause", "resume", "reconnect", "delete"].map((v) => `connections.${v}`));
});
