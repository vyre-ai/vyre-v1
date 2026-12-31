// This computer in Settings: the phone address (claim, copy, QR, release) and the one-time Windows sandbox setup.
import test from "node:test";
import assert from "node:assert/strict";
import { makeThisComputer } from "./this-computer.ts";
import type { PhoneInfo, ThisComputerDeps } from "./this-computer.ts";
import { fakeEl, flush, manualClock, press, pressables, type, words } from "./test-dom.ts";
import { WIN_SANDBOX } from "./computers-model.ts";

const LINK = "https://alex.vyre.run/#box=abc";
const HELD: PhoneInfo = { state: "claimed", name: "alex", link: LINK, url: "https://alex.vyre.run", online: true };
const NONE: PhoneInfo = { state: "none", online: false };

interface Opts { phone?: PhoneInfo | Error; after?: PhoneInfo; actFails?: boolean; extra?: Partial<ThisComputerDeps> }
async function page(o: Opts = {}) {
  const el = fakeEl();
  const clock = manualClock();
  const acts: { a: string; input: unknown }[] = [];
  let now: PhoneInfo | Error = o.phone ?? NONE;
  let reads = 0;
  const tc = makeThisComputer({
    look: async () => { reads++; if (now instanceof Error) throw now; return structuredClone(now); },
    act: async (a, input) => { acts.push({ a, input }); if (o.actFails) throw new Error("no"); if (o.after) now = o.after; },
    redraw: () => { el.innerHTML = tc.html(); },
    nonce: () => "n1",
    space: () => "Northwind",
    later: (fn, ms) => void clock.after(ms, fn),
    still: () => false,
    shown: () => true,
    gone: () => false,
    copied: () => false,
    L: (h, cls) => `<p class="${cls ?? ""}">${h}</p>`,
    pw: (t, a, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    btn: (t, a, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    inp: (k, ph, v) => `<input data-in="${k}" placeholder="${ph}" value="${v}">`,
    invoke: null,
    ...o.extra,
  });
  el.addEventListener("click", (e) => { const a = (e as { target: { dataset: { a?: string } } }).target.dataset.a ?? ""; if (a.startsWith("tc-")) tc.press(a.slice(3)); });
  el.addEventListener("input", (e) => { const t = (e as { target: { dataset: { in: string }; value: string } }).target; tc.input(t.dataset.in, t.value); });
  el.innerHTML = tc.html();
  const first = el.innerHTML;
  await tc.load();
  await flush();
  return { el, acts, clock, first, set: (p: PhoneInfo | Error) => { now = p; }, reads: () => reads };
}

test("says it is looking before the answer is in", async () => {
  const { first } = await page();
  assert.ok(first.includes("Looking for your phone address."), first);
});

test("claiming a name sends the tidied name and then shows the address", async () => {
  const { el, acts } = await page({ after: HELD });
  press(el, "Claim a name");
  type(el, "tcname", " Alex.vyre.run ");
  press(el, "Claim");
  await flush();
  assert.deepEqual(acts, [{ a: "settings.phone-claim", input: { idempotencyKey: "phone-n1", name: "alex", nickname: "Northwind" } }]);
  assert.ok(words(el).includes("alex.vyre.run Online"), words(el));
});

test("a name that will not do says the rule and makes no call", async () => {
  const { el, acts } = await page();
  press(el, "Claim a name");
  type(el, "tcname", "1x");
  press(el, "Claim");
  assert.ok(words(el).includes("3 to 32 letters, numbers or dashes, starting with a letter"), words(el));
  assert.equal(acts.length, 0);
  press(el, "Cancel");
  assert.ok(words(el).includes("Claim a name"), words(el));
});

test("a claim that does not go says so and keeps the field", async () => {
  const { el } = await page({ actFails: true });
  press(el, "Claim a name");
  type(el, "tcname", "alex");
  press(el, "Claim");
  await flush();
  assert.ok(words(el).includes("Could not start. Try again."), words(el));
  assert.ok(el.innerHTML.includes('data-in="tcname"'));
});

test("a held address can be copied, and released only after asking", async () => {
  const { el, acts } = await page({ phone: HELD, after: NONE });
  const copy = pressables(el).find((b) => b.textContent === "Copy link")!;
  assert.equal(copy.dataset.a, "copy");
  assert.equal(copy.dataset.txt, LINK);
  press(el, "Release");
  assert.ok(words(el).includes("Release alex.vyre.run?"), words(el));
  assert.equal(acts.length, 0);
  press(el, "Release");
  await flush();
  assert.deepEqual(acts, [{ a: "settings.phone-release", input: { idempotencyKey: "phone-n1" } }]);
  assert.ok(words(el).includes("Claim a name"), words(el));
});

test("a release that does not go says so", async () => {
  const { el } = await page({ phone: HELD, actFails: true });
  press(el, "Release");
  press(el, "Release");
  await flush();
  assert.ok(words(el).includes("Could not release it. Try again."), words(el));
});

test("offline says why a phone cannot reach it; failed offers another try with the reason", async () => {
  const off = await page({ phone: { ...HELD, online: false } });
  assert.ok(words(off.el).includes("Offline"));
  assert.ok(words(off.el).includes('A phone sees "asleep"'), words(off.el));
  const bad = await page({ phone: { state: "failed", online: false, name: "alex", detail: "That name is taken <b>" } });
  assert.ok(!bad.el.innerHTML.includes("<b>That") && !bad.el.innerHTML.includes("taken <b>"), bad.el.innerHTML);
  assert.ok(words(bad.el).includes("That name is taken"));
  press(bad.el, "Try again");
  assert.ok(bad.el.innerHTML.includes('value="alex"'), bad.el.innerHTML);
});

test("the QR shows only when a maker is given", async () => {
  const none = await page({ phone: HELD });
  assert.ok(!pressables(none.el).some((b) => b.textContent === "QR"));
  const { el } = await page({ phone: HELD, extra: { qr: () => [[true, false], [false, true]] } });
  press(el, "QR");
  assert.ok(el.innerHTML.includes("<svg"), el.innerHTML);
  press(el, "Done");
  assert.ok(!el.innerHTML.includes("<svg"));
});

test("while claiming it looks again each second, until the address is there", async () => {
  const { el, clock, set } = await page({ phone: { state: "claiming", online: false } });
  assert.ok(words(el).includes("Claiming"));
  set(HELD);
  clock.advance(1000);
  await flush();
  assert.ok(words(el).includes("alex.vyre.run Online"), words(el));
});

test("a read that fails says so and can be tried again; a host without phone access shows nothing", async () => {
  const { el, set } = await page({ phone: new Error("down") });
  assert.ok(words(el).includes("Phone access could not be loaded."), words(el));
  set(HELD);
  press(el, "Try again");
  await flush();
  assert.ok(words(el).includes("alex.vyre.run"), words(el));
  const gone = Object.assign(new Error("x"), { name: "NotAvailableError" });
  assert.equal((await page({ phone: gone })).el.innerHTML, "");
});

const shell = (state: unknown, setup: () => Promise<unknown>) => {
  const calls: string[] = [];
  return { calls, invoke: async (cmd: string) => { calls.push(cmd); return cmd === "windows_sandbox_state" ? state : setup(); } };
};

test("the Windows setup is offered only while WSL is off on a computer that can", async () => {
  for (const state of [{ supported: false, on: false }, { supported: true, on: true }]) {
    const { el } = await page({ extra: { invoke: shell(state, async () => null).invoke } });
    assert.ok(!words(el).includes(WIN_SANDBOX.label), words(el));
  }
  assert.ok(!words((await page()).el).includes(WIN_SANDBOX.label));
});

test("setting it up asks Windows once, then says to restart", async () => {
  let done = (): void => {};
  const s = shell({ supported: true, on: false }, () => new Promise<void>((r) => { done = r; }));
  const { el } = await page({ extra: { invoke: s.invoke } });
  press(el, "Set up");
  assert.ok(words(el).includes("Waiting for Windows"), words(el));
  assert.ok(!pressables(el).some((b) => b.textContent === "Set up"));
  done();
  await flush();
  assert.ok(words(el).includes(WIN_SANDBOX.restart), words(el));
  assert.deepEqual(s.calls, ["windows_sandbox_state", "setup_windows_sandbox"]);
});

test("what Windows answered is shown, and it can be tried again", async () => {
  const s = shell({ supported: true, on: false }, async () => { throw "Consent was refused."; });
  const { el } = await page({ extra: { invoke: s.invoke } });
  press(el, "Set up");
  await flush();
  assert.ok(words(el).includes("Consent was refused."), words(el));
  assert.ok(pressables(el).some((b) => b.textContent === "Set up"));
});
