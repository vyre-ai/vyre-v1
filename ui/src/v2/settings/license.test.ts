// The Vyre license in Settings (license.status, license.activate): its state in words, the notice for everyone while it is not active, the sentence about what the Space sends, and a hidden field for the code.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";
import { makeSettingsLoad } from "./sample.ts";

const SENDS = "To activate and renew, your Space sends Vyre only four things: the license code, the Space’s public key, how many people it has, and the Vyre version. Vyre never sees anything about your work.";

async function open(license: Record<string, unknown> | null, act?: (a: string, i?: unknown) => Promise<unknown>, tokens = ["still", "page=general"]) {
  const el = fakeEl();
  const load = makeSettingsLoad();
  const k = fakeCtx({ "settings.load": load, "settings.license": license }, { view: "settings", start: tokens });
  if (act) k.ctx.data = { ...k.ctx.data, act: async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); return act(a, i); } };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, ...k };
}
const base = { state: "active", customer: "Northwind", seats: 12, expiresAt: Date.UTC(2027, 11, 1), spaceKey: "SPK-7F3A", sends: SENDS };

test("an active license says who it is for, for how many, and the sentence about what the Space sends, word for word", async () => {
  const { el } = await open(base);
  const w = words(el);
  assert.ok(w.includes("Vyre is active for Northwind, 12 people, ends"), w.slice(-500));
  assert.ok(w.includes(SENDS));
  assert.ok(w.includes("SPK-7F3A"));
});

test("while it is not active everyone sees the notice, on the page and in the part", async () => {
  for (const state of ["grace", "lapsed", "none"]) {
    const { el } = await open({ ...base, state, notice: `Notice for ${state}.` }, undefined, ["still"]);
    assert.ok(words(el).includes(`Notice for ${state}.`), state);
  }
  const ok = await open(base, undefined, ["still"]);
  assert.ok(!words(ok.el).includes("Notice for"));
});

test("the code goes once to the door, from a hidden field, and is not drawn back; the state is read again", async () => {
  let state = "lapsed";
  const { el, acts } = await open({ ...base, state: "lapsed", notice: "Vyre is lapsed." }, async () => { state = "active"; return { ok: true }; });
  press(el, "x-licopen");
  assert.match(el.innerHTML, /type="password"[^>]*data-in="liccode"/);
  type(el, "liccode", "LIC-SECRET-0123456789");
  assert.ok(!el.innerHTML.includes("SECRET"));
  press(el, "x-licgo");
  await flush();
  assert.deepEqual(acts.find((a) => a.a === "settings.license-activate")?.input, { code: "LIC-SECRET-0123456789" });
  assert.ok(!el.innerHTML.includes("SECRET"));
  assert.equal(state, "active");
});

test("a refusal shows as the product says it, and the field stays open", async () => {
  const refuse = Object.assign(new Error("x"), { sentence: "That code is not right. Check it and try again." });
  const { el } = await open(base, async () => { throw refuse; });
  press(el, "x-licopen");
  type(el, "liccode", "WRONG-CODE-0123456789");
  press(el, "x-licgo");
  await flush();
  assert.ok(words(el).includes("That code is not right. Check it and try again."));
  assert.ok(el.innerHTML.includes('data-in="liccode"'));
});

test("with no answer the page says the license could not be loaded and invents nothing", async () => {
  const el = fakeEl();
  const k = fakeCtx({}, { view: "settings", start: ["still", "page=general"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  assert.ok(words(el).includes("The license could not be loaded."));
});

test("a license file is picked from the person's own press, read, and sent once to the door; nothing is drawn", async () => {
  let picked: { accept: string; multiple: boolean } | null = null;
  const { el, acts, ctx } = await open({ ...base, state: "none", notice: "No license." }, async () => ({ ok: true }));
  (ctx as unknown as { pickFile: (o: { accept: string; multiple: boolean }) => Promise<unknown[]> }).pickFile = async (o) => { picked = o; return [{ text: async () => "LICENSE-FILE-CONTENT" }]; };
  press(el, "x-licfile");
  await flush();
  assert.deepEqual(picked, { accept: ".lic,.txt", multiple: false });
  assert.deepEqual(acts.find((a) => a.a === "settings.license-install")?.input, { file: "LICENSE-FILE-CONTENT" });
  assert.ok(acts.some((a) => a.a === "settings.file-waiting"), "what waited for a code is filed");
  assert.ok(!el.innerHTML.includes("LICENSE-FILE-CONTENT"));
});

test("cancelling the file pick does nothing", async () => {
  const { el, acts, ctx } = await open(base);
  (ctx as unknown as { pickFile: () => Promise<null> }).pickFile = async () => null;
  press(el, "x-licfile");
  await flush();
  assert.ok(!acts.some((a) => a.a === "settings.license-install"));
});

test("an upgraded Space\x27s 30 days are one plain line and the place for the code, not a license that \x27ended\x27", async () => {
  const notice = "This Space came from Vyre 1. Everything keeps working until 21 January 2027.";
  const up = { state: "grace", spaceKey: "SPK-7F3A", sends: SENDS, graceDaysLeft: 30, notice };
  const { el } = await open(up);
  const w = words(el);
  assert.ok(w.includes(notice), w.slice(-500));
  assert.ok(w.includes("Enter a license code"));
  assert.ok(!w.includes("grace period") && !w.includes("in grace"), w);
  // to everyone else the call carries no notice, and the screen says nothing about it
  const other = await open({ state: "grace", spaceKey: "SPK-7F3A", sends: SENDS });
  assert.ok(!words(other.el).includes("grace"), words(other.el));
});

test("a license that is over says when it ended, not when it ends", async () => {
  for (const state of ["grace", "lapsed"]) {
    const { el } = await open({ ...base, state, expiresAt: Date.UTC(2026, 0, 10) });
    const w = words(el);
    assert.ok(w.includes("The license for Northwind ended on"), w.slice(-500));
    assert.ok(!w.includes(", ends"), state);
  }
});

test("one person on their own computer sees nothing about a license", async () => {
  const { el } = await open({ state: "free", notice: null, sends: SENDS });
  assert.ok(!words(el).includes("License"), words(el).slice(-400));
  assert.ok(!el.innerHTML.includes('data-in="liccode"'));
});

test("somebody who came to enter a code finds the field already open", async () => {
  const { el } = await open(base, undefined, ["still", "page=general", "license"]);
  assert.match(el.innerHTML, /data-in="liccode"/);
});

test("a free person who pressed Enter a license code gets the field, not an empty page", async () => {
  const { el } = await open({ state: "free", notice: null, sends: SENDS }, undefined, ["still", "page=general", "license"]);
  assert.match(el.innerHTML, /data-in="liccode"/);
});

test("Enter in the code field does what Activate does, once; an empty field sends nothing", async () => {
  const { el, acts } = await open({ ...base, state: "lapsed", notice: "Vyre is lapsed." }, async () => ({ ok: true }));
  press(el, "x-licopen");
  const enter = () => { for (const f of el._l["keydown"] ?? []) f({ key: "Enter", target: { dataset: { in: "liccode" }, closest: () => null }, preventDefault() {} }); };
  enter();
  assert.ok(!acts.some((a) => a.a === "settings.license-activate"));
  type(el, "liccode", "LIC-SECRET-0123456789");
  enter();
  enter();
  await flush();
  assert.deepEqual(acts.filter((a) => a.a === "settings.license-activate").map((a) => a.input), [{ code: "LIC-SECRET-0123456789" }]);
});

test("half a pasted code is answered in plain words, is not sent, and the field stays open", async () => {
  const { el, acts } = await open(base);
  press(el, "x-licopen");
  type(el, "liccode", "NOT-A-REAL");
  press(el, "x-licgo");
  await flush();
  assert.ok(words(el).includes("That does not look like a license code. Check it and try again."));
  assert.ok(el.innerHTML.includes('data-in="liccode"'));
  assert.ok(!acts.some((a) => a.a === "settings.license-activate"));
});
