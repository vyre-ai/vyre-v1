// The door's password form and second step, the unclaimed door, and the claim page with its recovery code (the 1.0 flows, on /v2).
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words, pressables } from "./test-dom.ts";
import { makeStartLoad } from "./sample.ts";

type Act = (a: string, i?: unknown) => Promise<unknown>;
async function open(view: string, tokens: string[], answers: Record<string, unknown> = {}, act?: Act) {
  const el = fakeEl();
  const k = fakeCtx({ "start.load": makeStartLoad(), ...answers }, { view, start: ["still", ...tokens] });
  if (act) k.ctx.data = { ...k.ctx.data, act: async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); return act(a, i); } };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, ...k };
}
const ins = (acts: { a: string; input: unknown }[]) => acts.filter((a) => a.a === "start.sign-in").map((a) => a.input as Record<string, unknown>);

test("the door offers only the ways the Space has, and names the Space", async () => {
  const { el } = await open("door", ["out"], { "start.options": { name: "Walk Law", password: true, github: false, unclaimed: false } });
  assert.ok(words(el).includes("Walk Law"));
  const a = pressables(el).map((b) => b.dataset.a);
  // a password is the only way in: its fields are there at once, and no other way is offered
  assert.ok(el.innerHTML.includes('data-k="dpw"') && a.includes("dsubmit") && !a.includes("dprov") && !a.includes("dpass"), a.join(","));
});

test("a Space nobody owns says so and how to claim it, with no way in to try", async () => {
  const { el } = await open("door", [], { "start.options": { name: "Walk Law", password: true, unclaimed: true } });
  const w = words(el);
  assert.ok(w.includes("Nobody owns Walk Law yet."));
  assert.ok(w.includes("logs/claim-link.txt") && w.includes("restarting the server writes a new one"));
  assert.ok(!pressables(el).some((b) => b.dataset.a === "dpw"));
});

test("Password opens a form; the password is sent once, never drawn, and sign-in is reported only after the answer", async () => {
  const { el, acts, actions } = await open("door", ["out"], { "start.options": { name: "Walk Law", password: true, github: true } }, async () => ({ ok: true }));
  press(el, "dpw");
  assert.match(el.innerHTML, /data-k="dpw"[^>]*type="password"|type="password"[^>]*data-k="dpw"/);
  type(el, "duser", "Walker");
  type(el, "dpw", "Walk-Test-Pass-2026");
  assert.ok(!el.innerHTML.includes("Walk-Test-Pass-2026"));
  press(el, "dsubmit");
  assert.equal((actions as { type: string }[]).filter((a) => a.type === "in").length, 0, "nothing reported before the answer");
  await flush();
  assert.deepEqual(ins(acts), [{ via: "password", username: "walker", password: "Walk-Test-Pass-2026" }]);
  assert.equal((actions as { type: string }[]).filter((a) => a.type === "in").length, 1);
  assert.ok(!el.innerHTML.includes("Walk-Test-Pass-2026"));
  assert.ok(!JSON.stringify(actions).includes("Walk-Test-Pass"));
});

test("a second step is asked for when the Space owes one, and the code goes with the same sign-in", async () => {
  let n = 0;
  const { el, acts } = await open("door", ["out"], {}, async (a) => (a === "start.sign-in" && ++n === 1 ? { second: true } : { ok: true }));
  press(el, "dpw");
  type(el, "duser", "walker");
  type(el, "dpw", "Walk-Test-Pass-2026");
  press(el, "dsubmit");
  await flush();
  assert.ok(words(el).includes("Enter the code."), words(el));
  type(el, "dcode", "123456");
  press(el, "dcodego");
  await flush();
  assert.deepEqual(ins(acts)[1], { via: "password", username: "walker", password: "Walk-Test-Pass-2026", code: "123456" });
});

test("a refused password says the product's line, empties the password and keeps the username", async () => {
  const refuse = Object.assign(new Error("x"), { sentence: "That username or password is not right." });
  const { el, actions } = await open("door", ["out"], {}, async () => { throw refuse; });
  press(el, "dpw");
  type(el, "duser", "walker");
  type(el, "dpw", "wrong");
  press(el, "dsubmit");
  await flush();
  assert.ok(words(el).includes("That username or password is not right."));
  assert.ok(el.innerHTML.includes('value="walker"'));
  assert.ok(!(actions as { type: string }[]).some((a) => a.type === "in"));
});

test("the claim page asks for a name, a username and a password twice, and checks them before sending anything", async () => {
  const { el, acts } = await open("claim", [], { "start.options": { name: "Walk Law" } });
  assert.ok(words(el).includes("Set up Walk Law."));
  press(el, "cgo");
  assert.ok(words(el).includes("Enter your name."));
  type(el, "cname", "Walker Lee");
  type(el, "cuser", "Walker");
  type(el, "cpw", "short");
  type(el, "cpw2", "short");
  press(el, "cgo");
  assert.ok(words(el).includes("A password needs at least 8 characters."));
  type(el, "cpw", "Walk-Test-Pass-2026");
  type(el, "cpw2", "Walk-Test-Pass-2027");
  press(el, "cgo");
  assert.ok(words(el).includes("The two passwords are not the same."));
  assert.equal(acts.filter((a) => a.a === "start.claim").length, 0);
});

test("a claim sends the typed words once and then shows the recovery code once, from the answer", async () => {
  const { el, acts, actions } = await open("claim", [], { "start.options": { name: "Walk Law" } }, async (a) => (a === "start.claim" ? { recoveryCode: "DEVA-KM3W-DYGZ-3Q8F" } : undefined));
  type(el, "cname", "Walker Lee");
  type(el, "cuser", "Walker");
  type(el, "cpw", "Walk-Test-Pass-2026");
  type(el, "cpw2", "Walk-Test-Pass-2026");
  press(el, "cgo");
  await flush();
  assert.deepEqual(acts.find((a) => a.a === "start.claim")?.input, { name: "Walker Lee", username: "walker", password: "Walk-Test-Pass-2026" });
  assert.ok(words(el).includes("Save your recovery code."));
  assert.ok(words(el).includes("This is the only time you will see it. Do not close this page until you have saved it."));
  assert.ok(words(el).includes("a new one can be made later in Settings, under Security"));
  assert.ok(el.innerHTML.includes("DEVA-KM3W-DYGZ-3Q8F"));
  assert.ok(!el.innerHTML.includes("Walk-Test-Pass-2026"));
  assert.ok(!JSON.stringify(actions).includes("DEVA-KM3W"), "the shell is never given the code");
  press(el, "csaved");
  await flush();
  assert.ok(acts.some((a) => a.a === "start.claim-done"));
  assert.ok(!el.innerHTML.includes("DEVA-KM3W-DYGZ-3Q8F"), "gone once the person says it is saved");
});

test("a refused claim says why and keeps the form", async () => {
  const dead = Object.assign(new Error("x"), { sentence: "That link was already used." });
  const { el } = await open("claim", [], {}, async () => { throw dead; });
  type(el, "cname", "Walker Lee");
  type(el, "cuser", "walker");
  type(el, "cpw", "Walk-Test-Pass-2026");
  type(el, "cpw2", "Walk-Test-Pass-2026");
  press(el, "cgo");
  await flush();
  assert.ok(words(el).includes("That link was already used."));
  assert.ok(pressables(el).some((b) => b.dataset.a === "cgo"));
});

test("a setup link shows its code to compare with the server's; without one no line is shown", async () => {
  const withCode = await open("claim", [], { "start.options": { name: "Walk Law", code: "6471 0334 79e8 49d4" } });
  assert.ok(words(withCode.el).includes("Check this code matches the one your server printed: 6471 0334 79e8 49d4"));
  const without = await open("claim", [], { "start.options": { name: "Walk Law" } });
  assert.ok(!words(without.el).includes("your server printed"));
});

test("a Space with no name asks for the company name and sends it with the claim", async () => {
  const { el, acts } = await open("claim", [], { "start.options": { name: "" } }, async (a) => (a === "start.claim" ? { recoveryCode: "DEVA-KM3W-DYGZ-3Q8F" } : undefined));
  type(el, "cname", "Walker Lee");
  type(el, "cuser", "walker");
  type(el, "cpw", "Walk-Test-Pass-2026");
  type(el, "cpw2", "Walk-Test-Pass-2026");
  press(el, "cgo");
  assert.ok(words(el).includes("Enter the company name."));
  type(el, "cco", "Walk Law");
  type(el, "cpw", "Walk-Test-Pass-2026");
  type(el, "cpw2", "Walk-Test-Pass-2026");
  press(el, "cgo");
  await flush();
  assert.deepEqual(acts.find((a) => a.a === "start.claim")?.input, { name: "Walker Lee", username: "walker", password: "Walk-Test-Pass-2026", spaceName: "Walk Law" });
  const named = await open("claim", [], { "start.options": { name: "Walk Law" } });
  assert.ok(!named.el.innerHTML.includes('data-k="cco"'), "a Space that has a name is not asked again");
});
