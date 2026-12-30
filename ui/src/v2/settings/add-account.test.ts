// Settings, AI accounts, Add an account: what a person does there, through the shared sign-in.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, words, type FakeEl } from "./test-dom.ts";
import { makeAddAccount } from "./add-account.ts";
import { signinMaps } from "../aisignin/maps.ts";

function page(answers: Record<string, () => unknown> = {}) {
  const calls: [string, Record<string, unknown>][] = [];
  const boxes: { node: FakeEl; row: FakeEl; body: FakeEl }[] = [];
  let done = 0, room = true;
  const all: Record<string, () => unknown> = { "providers.local_signins": () => ({ claudeCode: false }), ...answers };
  const adding = makeAddAccount({
    call: async (cap, input) => { calls.push([cap, input as Record<string, unknown>]); return all[cap]!(); },
    after: (_ms, fn) => fn(),
    done: () => { done++; },
    make: () => { const b = { node: fakeEl(), row: fakeEl(), body: fakeEl() }; boxes.push(b); return b as never; },
  });
  const el = { querySelector: () => (room ? { replaceWith: () => undefined } : null) } as unknown as HTMLElement;
  const draw = (company = false) => adding.mount(el, company);
  const at = () => boxes.at(-1)!;
  const fire = async (part: FakeEl, type: string, target: unknown, more: Record<string, unknown> = {}) => { for (const f of [...(part._l[type] ?? [])]) f({ target, preventDefault: () => undefined, ...more }); await flush(); };
  const thing = (data: Record<string, string>) => { const t = { dataset: data, closest: () => t }; return t; };
  return {
    calls, boxes, draw, at,
    done: () => done,
    away: () => { room = false; draw(); },
    choose: (k: string) => fire(at().row, "click", thing({ si: "provider", k })),
    enter: (k: string, value: string) => fire(at().body, "keydown", { dataset: { k }, value }, { key: "Enter" }),
    sent: (cap: string) => calls.filter((c) => c[0] === cap).map((c) => c[1]),
  };
}

test("an address is added as a model with no key, and tried", async () => {
  const p = page({ "providers.add": () => ({ provider: { id: "p1" } }), "providers.test": () => ({ ok: true }) });
  p.draw();
  await p.choose("more");
  await p.choose("key");
  await p.enter("key", "http://localhost:11434");
  const add = p.sent("providers.add")[0]!;
  assert.equal(add.connection, "local_model");
  assert.equal(add.address, "http://localhost:11434");
  assert.equal(add.apiKey, undefined);
  assert.equal(p.done(), 1);
});

test("drawing the page again keeps the same sign-in, and leaving the block ends it", async () => {
  let answer: (v: unknown) => void = () => undefined;
  const p = page({ "providers.add": () => new Promise((r) => { answer = r; }) });
  p.draw();
  p.draw();
  assert.equal(p.boxes.length, 1);
  await p.choose("gpt");
  await p.enter("key", "sk-proj-SECRETSECRET");
  p.away();
  answer({ provider: { id: "p1" } });
  await flush();
  assert.equal(p.done(), 0, "an answer for a sign-in that was left is dropped");
});

test("choosing who a key is for starts the sign-in again, and a company key goes to the company", async () => {
  const p = page({ "providers.space_key.set": () => ({}) });
  p.draw(false);
  p.draw(true);
  assert.equal(p.boxes.length, 2);
  await p.choose("gpt");
  await p.enter("key", "sk-proj-SECRETSECRET");
  assert.equal(p.sent("providers.space_key.set")[0]!.providerKey, "openai");
  assert.equal(p.sent("providers.add").length, 0);
  assert.ok(!words(p.at().body).includes("SECRET"));
});

test("every call the sign-in makes has its way to the server", () => {
  for (const cap of ["local_signins", "subscription_start", "subscription_complete", "add", "space_key.set", "custom_add", "test", "remove"]) {
    assert.equal(signinMaps[`signin.providers.${cap}`]?.cap, `providers.${cap}`);
  }
});
