// The first four steps: what a person sees and what gets sent. A fake frame stands in: two places to draw in, and the app's side (env) recorded.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, type FakeEl } from "../start/test-dom.ts";
import { doorStep } from "./door.ts";
import { youStep, usernameFor, hintFor } from "./you.ts";
import { keyStep } from "./key.ts";
import { licenseStep } from "./license.ts";
import { forget, heldDraft, hold, takeLine } from "./secret.ts";
import { shrink } from "./photo.ts";
import { FOOT_HTML } from "./foot.ts";
import type { Step, StepCtx } from "./types.ts";

const PW = "correct horse 9";
function frame(o: { facts?: Record<string, unknown>; claim?: (v: unknown) => Promise<void>; call?: (cap: string, i: unknown) => Promise<unknown>; signIn?: (v: unknown) => Promise<void> } = {}) {
  const floor = fakeEl(), under = fakeEl(), seen: { done: unknown[]; back: number; later: number; set: unknown[]; claims: Record<string, unknown>[]; signIns: Record<string, unknown>[]; copied: string[]; calls: [string, unknown][]; head: string } =
    { done: [], back: 0, later: 0, set: [], claims: [], signIns: [], copied: [], calls: [], head: "" };
  const facts = { how: "new", name: "", ...o.facts };
  let codes = 0;
  const stop = new AbortController();
  const c = {
    floor, under, facts, signal: stop.signal,
    head: (t: string) => { seen.head = t; }, who: () => undefined,
    set: (p: object) => { seen.set.push(p); Object.assign(facts, p); },
    call: o.call ? (cap: string, i: unknown) => { seen.calls.push([cap, i]); return o.call!(cap, i); } : null,
    env: {
      place: "my server",
      newRecoveryCode: () => `AAAA-BBBB-CCCC-DDD${++codes}`,
      claim: async (v: Record<string, unknown>) => { seen.claims.push(v); await o.claim?.(v); },
      copy: async (t: string) => { seen.copied.push(t); },
      signIn: async (v: Record<string, unknown>) => { seen.signIns.push(v); await o.signIn?.(v); },
      savePhoto: async () => undefined,
    },
    done: (p?: unknown) => { seen.done.push(p); }, later: () => { seen.later++; }, back: () => { seen.back++; },
  } as unknown as StepCtx;
  return { c, floor, under, seen, stop };
}
const fire = (el: FakeEl, type: string, target: Record<string, unknown>, more: Record<string, unknown> = {}) => { for (const f of [...(el._l[type] ?? [])]) f({ target, preventDefault: () => undefined, ...more }); };
const press = (el: FakeEl, a: string, v?: string) => { const b = { dataset: { a, ...(v ? { v } : {}) } }; fire(el, "click", { closest: () => b }); };
const type = (el: FakeEl, k: string, value: string) => fire(el, "input", { dataset: { k }, value });
const open = (s: Step, f: ReturnType<typeof frame>) => { s.open(f.c); return f; };

test("welcome shows three doors, and each says how the person comes in", () => {
  const f = open(doorStep, frame());
  for (const words of ["Start fresh", "I was invited", "I have Vyre"]) assert.ok(f.floor.innerHTML.includes(words), words);
  for (const how of ["new", "invited", "have"]) press(f.floor, "how", how);
  assert.deepEqual(f.seen.done, [{ how: "new" }, { how: "invited" }, { how: "have" }]);
});

test("a sign-in name is offered from the name, and the hint counts down to 8", () => {
  assert.equal(usernameFor("Ivan Ivers"), "ivan");
  assert.equal(usernameFor("Al Bo"), "albo");
  assert.equal(usernameFor("Zoë"), "zoe");
  assert.equal(hintFor("abc"), "5 more");
  assert.equal(hintFor("abcdefgh"), "Your Vault is locked with it.");
});

test("you goes on only with a name and 8 letters; the password is kept in memory and given to nobody", () => {
  forget();
  const f = open(youStep, frame());
  type(f.under, "pw", PW);
  press(f.under, "next");
  type(f.under, "name", "Ivan Ivers");
  type(f.under, "pw", "seven77");
  press(f.under, "next");
  assert.equal(f.seen.done.length, 0);
  assert.equal(heldDraft(), null);
  type(f.under, "pw", PW);
  press(f.under, "next");
  assert.deepEqual(f.seen.done, [{ name: "Ivan Ivers", company: undefined }]);
  assert.deepEqual(heldDraft(), { user: "ivan", password: PW });
  assert.ok(!JSON.stringify([f.seen.done, f.seen.set]).includes(PW));
  assert.ok(!f.under.innerHTML.includes(PW));
});

test("for a company its name is asked too, and a typed name is shown as text", () => {
  forget();
  const f = open(youStep, frame({ facts: { name: '<img onerror="x">', company: "Acme" } }));
  assert.ok(!f.under.innerHTML.includes("<img onerror"));
  type(f.under, "name", "Maya");
  type(f.under, "pw", PW);
  type(f.under, "co", "  ");
  press(f.under, "next");
  assert.equal(f.seen.done.length, 0);
  type(f.under, "co", "Northwind");
  press(f.under, "next");
  assert.deepEqual(f.seen.done, [{ name: "Maya", company: "Northwind" }]);
});

test("the key page with no password (a reload) goes back and makes nothing", () => {
  forget();
  const f = open(keyStep, frame({ facts: { name: "Maya" } }));
  assert.equal(f.seen.back, 1);
  assert.equal(f.seen.claims.length, 0);
});

test("the code is shown before there is an account; 'I saved it' makes it once, with that code", async () => {
  hold({ user: "maya", password: PW });
  let answer!: () => void;
  const f = open(keyStep, frame({ facts: { name: "Maya", company: "Northwind" }, claim: () => new Promise<void>((r) => { answer = r; }) }));
  assert.match(f.under.innerHTML, /DDD1/);
  assert.equal(f.seen.claims.length, 0, "nothing exists until the person says they saved it");
  press(f.under, "copy");
  press(f.under, "kept");
  press(f.under, "kept");
  assert.equal(f.seen.claims.length, 1);
  assert.deepEqual(f.seen.claims[0], { name: "Maya", username: "maya", password: PW, recoveryCode: "AAAA-BBBB-CCCC-DDD1", spaceName: "Northwind" });
  assert.deepEqual(f.seen.copied, ["AAAA-BBBB-CCCC-DDD1"]);
  answer();
  await flush();
  assert.equal(f.seen.done.length, 1);
  assert.equal(heldDraft(), null, "the password is forgotten once the account is made");
});

test("when setting up fails the same code is kept and can be sent again", async () => {
  hold({ user: "maya", password: PW });
  let tries = 0;
  const f = open(keyStep, frame({ facts: { name: "Maya" }, claim: async () => { if (++tries === 1) throw new Error("Couldn't reach the Space."); } }));
  press(f.under, "kept");
  await flush();
  assert.equal(f.seen.done.length, 0);
  assert.ok(heldDraft());
  press(f.under, "kept");
  await flush();
  assert.equal(f.seen.done.length, 1);
  assert.equal(f.seen.claims[1]!["recoveryCode"], f.seen.claims[0]!["recoveryCode"]);
});

test("a username that is taken sends the person back to choose another", async () => {
  hold({ user: "maya", password: PW });
  const f = open(keyStep, frame({ facts: { name: "Maya" }, claim: async () => { throw Object.assign(new Error("That username is taken. Choose another."), { failure: "taken" }); } }));
  press(f.under, "kept");
  await flush();
  assert.equal(f.seen.back, 1);
  assert.equal(takeLine(), "That username is taken. Choose another.");
});

test("the license is asked only when there is none", async () => {
  const has = open(licenseStep, frame({ call: async () => ({ state: "active" }) }));
  await flush();
  assert.equal(has.seen.done.length, 1);
  const broken = open(licenseStep, frame({ call: async () => { throw new Error("no"); } }));
  await flush();
  assert.equal(broken.seen.done.length, 1, "a status that can not be read does not hold anybody at the door");
});

test("the name page names the computer the person is really on", () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    for (const [platform, words] of [["Win32", "this PC"], ["MacIntel", "this Mac"], ["", "this computer"]] as const) {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform, userAgent: "" } });
      const f = frame();
      (f.c.env as { place: string }).place = "this computer";
      open(youStep, f);
      assert.ok(f.under.innerHTML.includes(`, on ${words}</span>`), `${platform}: ${words}`);
    }
  } finally {
    if (had) Object.defineProperty(globalThis, "navigator", had);
  }
});

test("one person on their own computer is never asked for a license; a company there is", async () => {
  const none = async () => ({ state: "none" });
  const solo = frame({ call: none });
  (solo.c.env as { place: string }).place = "this computer";
  open(licenseStep, solo);
  await flush();
  assert.equal(solo.seen.done.length, 1);
  assert.equal(solo.seen.calls.length, 0);
  assert.equal(solo.under.innerHTML, "");
  const firm = frame({ facts: { company: "Northwind" }, call: none });
  (firm.c.env as { place: string }).place = "this computer";
  open(licenseStep, firm);
  await flush();
  assert.equal(firm.seen.done.length, 0);
  assert.match(firm.under.innerHTML, /license/i);
});

test("a code of the wrong shape is not sent, a good one is, a refusal is said, and Later leaves", async () => {
  const f = open(licenseStep, frame({ call: async (cap, i) => (cap === "license.status" ? { state: "none", sends: "Activation sends your code." } : Promise.reject(Object.assign(new Error((i as { code: string }).code), { sentence: "That code was used." }))) }));
  await flush();
  assert.match(f.under.innerHTML, /Activation sends your code\./);
  type(f.under, "code", "short");
  press(f.under, "go");
  assert.equal(f.seen.calls.length, 1);
  type(f.under, "code", "VYRE-ABCD-EFGH-JKLM");
  press(f.under, "go");
  await flush();
  assert.deepEqual(f.seen.calls[1], ["license.activate", { code: "VYRE-ABCD-EFGH-JKLM" }]);
  assert.equal(f.seen.done.length, 0);
  assert.ok(!f.under.innerHTML.includes("VYRE-ABCD"), "a typed code is never drawn back");
  press(f.under, "later");
  assert.equal(f.seen.later, 1);
});

test("the foot line has the maker and the Terms from the site", () => {
  assert.match(FOOT_HTML, /Clearfield Labs/);
  assert.match(FOOT_HTML, /Last updated/);
  assert.equal((FOOT_HTML.match(/<section>/g) ?? []).length, 7);
});

test("I have Vyre: a username and the password sign in, and no account is made", async () => {
  forget();
  const f = open(youStep, frame({ facts: { how: "have" } }));
  assert.equal(f.seen.head, "Welcome back.");
  assert.doesNotMatch(f.under.innerHTML, /Choose a password|for just me|data-k=.name./);
  press(f.under, "next"); await flush();
  assert.equal(f.seen.signIns.length, 0, "nothing is sent with empty fields");
  type(f.under, "user", "Maya "); type(f.under, "pw", "old pass");
  press(f.under, "next"); press(f.under, "next"); await flush();
  assert.deepEqual(f.seen.signIns, [{ username: "maya", password: "old pass" }]);
  assert.equal(f.seen.claims.length, 0);
  assert.equal(f.seen.done.length, 1);
  assert.equal(heldDraft(), null, "the password is not kept for a later step");
});

test("I have Vyre: a refused sign-in says why and can be tried again", async () => {
  let n = 0;
  const f = open(youStep, frame({ facts: { how: "have" }, signIn: async () => { if (!n++) throw new Error("That username and password do not match."); } }));
  const line = { textContent: "" };
  f.under.querySelector = (s) => (s === "[data-r=err]" ? line : null);
  type(f.under, "user", "maya"); type(f.under, "pw", "wrong");
  press(f.under, "next"); await flush();
  assert.equal(f.seen.done.length, 0);
  assert.match(line.textContent, /do not match/);
  press(f.under, "next"); await flush();
  assert.equal(f.seen.done.length, 1);
});

test('a lost answer keeps the same key and password: no way back to a new one, and the retry sends the same', async () => {
  hold({ user: 'maya', password: PW });
  const f = open(keyStep, frame({ facts: { name: 'Maya' }, claim: async () => { throw new Error("Couldn't reach the Space."); } }));
  press(f.under, 'kept');
  await flush();
  press(f.under, 'back');
  assert.equal(f.seen.back, 0);
  press(f.under, 'kept');
  await flush();
  assert.equal(f.seen.claims.length, 2);
  assert.deepEqual(f.seen.claims[1], f.seen.claims[0]);
});

test('a used link on the first press says it may be old, and keeps both Sign in and Back', async () => {
  hold({ user: 'maya', password: PW });
  const c = frame({ facts: { name: 'Maya' }, claim: async () => { throw Object.assign(new Error('This Vyre already has an account.'), { failure: 'used' }); } });
  (c.c as { canBack: boolean }).canBack = true;
  const f = open(keyStep, c);
  press(f.under, 'kept');
  await flush();
  assert.match(f.under.innerHTML, /server shows a new one/);
  assert.match(f.under.innerHTML, /first recovery key you saved/, 'after a reload nothing else says which key works');
  assert.match(f.under.innerHTML, /data-a="signin"/);
  assert.match(f.under.innerHTML, /data-a="back"/);
  press(f.under, 'back');
  assert.equal(f.seen.back, 1);
  press(f.under, 'signin');
  assert.match(f.under.innerHTML, /Your password/);
  assert.match(f.under.innerHTML, /data-a="back"/, 'someone with no account is not shut in');
});

test('used after a lost answer is our own account: Sign in only, and it goes on', async () => {
  hold({ user: 'maya', password: PW });
  let n = 0;
  const f = open(keyStep, frame({ facts: { name: 'Maya' }, claim: async () => { if (!n++) throw new Error("Couldn't reach the Space."); throw Object.assign(new Error('This Vyre already has an account.'), { failure: 'used' }); } }));
  press(f.under, 'kept');
  await flush();
  press(f.under, 'kept');
  await flush();
  assert.match(f.under.innerHTML, /data-a="signin"/);
  assert.match(f.under.innerHTML, /first recovery key you saved/);
  assert.ok(!f.under.innerHTML.includes('data-a="back"'));
  press(f.under, 'back');
  assert.equal(f.seen.back, 0);
  press(f.under, 'signin');
  assert.match(f.under.innerHTML, /Your password/);
  assert.ok(!f.under.innerHTML.includes('data-a="back"'), 'no way back to a second key');
  type(f.under, 'user', 'maya');
  type(f.under, 'pw', PW);
  press(f.under, 'next');
  await flush();
  assert.equal(f.seen.signIns.length, 1);
  assert.equal(f.seen.done.length, 1);
  assert.equal(heldDraft(), null);
});

test('a clear refusal made nothing, so Back stays; after a lost answer it does not come back', async () => {
  const refused = () => Object.assign(new Error('Too many tries. Wait a moment.'), { failure: 'refused' });
  hold({ user: 'maya', password: PW });
  const f = open(keyStep, frame({ facts: { name: 'Maya' }, claim: async () => { throw refused(); } }));
  press(f.under, 'kept');
  await flush();
  press(f.under, 'back');
  assert.equal(f.seen.back, 1);

  hold({ user: 'maya', password: PW });
  let n = 0;
  const g = open(keyStep, frame({ facts: { name: 'Maya' }, claim: async () => { if (!n++) throw new Error("Couldn't reach the Space."); throw refused(); } }));
  press(g.under, 'kept');
  await flush();
  press(g.under, 'kept');
  await flush();
  press(g.under, 'back');
  assert.equal(g.seen.back, 0);
});

test('the name page goes back to the three doors', () => {
  forget();
  const c = frame();
  (c.c as { canBack: boolean }).canBack = true;
  const f = open(youStep, c);
  assert.match(f.under.innerHTML, /data-a="back"/);
  press(f.under, 'back');
  assert.equal(f.seen.back, 1);
});

test('a photo that can not be made small is not sent as it is', async () => {
  assert.equal(await shrink(new Blob(['place where it was taken'], { type: 'image/jpeg' })), null);
});

test("a picture that can not be read is not sent as it is", async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const before = { bitmap: g.createImageBitmap, canvas: g.OffscreenCanvas, report: g.reportError };
  g.createImageBitmap = async () => { throw new Error("broken picture"); };
  g.OffscreenCanvas = class {};
  g.reportError = () => undefined;
  try {
    assert.equal(await shrink(new Blob(["not a picture"])), null);
  } finally {
    Object.assign(g, { createImageBitmap: before.bitmap, OffscreenCanvas: before.canvas, reportError: before.report });
  }
});
