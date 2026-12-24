// The license step of the first run: before anything else, and so before the AI key; only for an owner or admin of a Space with no license.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words, pressables, type FakeEl } from "./test-dom.ts";
import { maps } from "./live.ts";

const CODE = "VYRE-ABCD-EFGH-JKLM";
const SENDS = "Activation sends your code and this Space's key.";
const none = { state: "none", features: [], spaceKey: "k", sends: SENDS };
const owner = { roles: ["rol_owner"], permissions: ["server.update"] };
const refuse = (code: string, sentence: string) => Object.assign(new Error(sentence), { name: "DataError", code, sentence });

async function open(over: Record<string, unknown> = {}, o: { view?: string; act?: (a: string, i: unknown) => Promise<unknown>; file?: string } = {}) {
  const el = fakeEl();
  const picks: unknown[] = [];
  const pickFile = async (p?: unknown) => { picks.push(p); return o.file === undefined ? null : ([{ size: o.file.length, text: async () => o.file }] as unknown as File[]); };
  const k = fakeCtx({ "start.license": none, "start.whoami": owner, ...over }, { view: o.view ?? "first", start: ["still"], pickFile });
  if (o.act) {
    const f = o.act;
    k.ctx.data = { ...k.ctx.data, act: (async (a: string, i?: unknown) => { k.acts.push({ a, input: i }); return f(a, i); }) as typeof k.ctx.data.act };
  }
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, picks, ...k };
}
const asks = (el: FakeEl) => pressables(el).some((b) => b.dataset.k === "lcode");
const goalScreen = (el: FakeEl) => pressables(el).some((b) => b.dataset.k === "goal");
const enter = (el: FakeEl, key: string) => { for (const f of el._l.keydown ?? []) f({ key: "Enter", target: { dataset: { k: key } } }); };

test("a new Space is asked for the license code before anything else, and says what is sent", async () => {
  const { el } = await open();
  assert.ok(asks(el));
  assert.ok(!goalScreen(el));
  assert.match(words(el), /Enter your license code\./);
  assert.ok(words(el).includes(SENDS));
  assert.ok(pressables(el).some((b) => b.textContent === "Activate"));
});

test("the step is skipped when the license is fine, unknown, not theirs to set, or they are only joining", async () => {
  for (const over of [
    { "start.license": { ...none, state: "active" } },
    { "start.license": { ...none, state: "grace" } },
    { "start.license": { ...none, state: "dev" } },
    { "start.license": null },
    { "start.whoami": { roles: ["rol_member"], permissions: ["thread.read"] } },
    { "start.whoami": { roles: ["rol_member"] } },
  ]) assert.ok(!asks((await open(over)).el), JSON.stringify(over));
  assert.ok(!asks((await open({}, { view: "join" })).el));
  assert.ok(!asks((await open({}, { view: "door" })).el));
  assert.ok(asks((await open({ "start.license": { ...none, state: "lapsed" } })).el));
  assert.ok(asks((await open({ "start.whoami": { roles: ["rol_admin"] } })).el));
});

test("Later moves on to the first screen and sends nothing", async () => {
  const { el, acts } = await open();
  press(el, "Later");
  assert.ok(goalScreen(el) && !asks(el));
  assert.deepEqual(acts, []);
});

test("Enter sends the code once, shows busy, then says it is active", async () => {
  let done!: () => void;
  const { el, acts } = await open({}, { act: () => new Promise<void>((r) => { done = r; }) });
  type(el, "lcode", `  ${CODE} `);
  enter(el, "lcode");
  assert.match(el.innerHTML, /disabled[^>]*>Activating</);
  enter(el, "lcode");
  assert.deepEqual(acts, [{ a: "start.license-activate", input: { code: CODE } }]);
  assert.ok(!el.innerHTML.includes(CODE), "the code is never drawn back");
  done(); await flush();
  assert.match(words(el), /Your license is active\./);
  press(el, "Continue");
  assert.ok(goalScreen(el));
});

test("a refused code shows the server's own words, escaped, and the step stays", async () => {
  for (const line of ["Vyre does not know that license code. Check it and try again.", "That license code already runs another Space. Ask Vyre to move it.", "That license has already ended. <b>Ask</b> Vyre."]) {
    const { el } = await open({}, { act: async () => { throw refuse("validation.precondition_failed", line); } });
    type(el, "lcode", CODE); press(el, "Activate"); await flush();
    assert.ok(words(el).includes(line), words(el));
    assert.ok(!el.innerHTML.includes("<b>Ask"));
    assert.ok(asks(el));
    assert.ok(!pressables(el).some((b) => b.dataset.a === "lic-file"), "the file way is for no connection");
  }
});

test("something that is not a code is answered here, and nothing is sent", async () => {
  const { el, acts } = await open();
  type(el, "lcode", "abc"); press(el, "Activate"); await flush();
  assert.match(words(el), /That does not look like a license code\./);
  assert.deepEqual(acts, []);
});

test("with no connection it says so and takes a license file", async () => {
  const offline = "Vyre could not be reached. Your Space keeps working, and it will try again on its own.";
  let bad = true;
  const { el, acts, picks } = await open({}, { file: "LICENSE-FILE", act: async (a) => {
    if (a === "start.license-activate") throw refuse("provider.network", offline);
    if (bad) { bad = false; throw refuse("validation.precondition_failed", "That license has already ended. Ask Vyre for a current one."); }
  } });
  type(el, "lcode", CODE); press(el, "Activate"); await flush();
  assert.ok(words(el).includes(offline));
  press(el, "Choose a license file"); await flush();
  assert.deepEqual(picks, [{ accept: ".lic,.txt" }]);
  assert.ok(words(el).includes("That license has already ended."));
  press(el, "Choose a license file"); await flush();
  assert.deepEqual(acts.at(-1), { a: "start.license-install", input: { file: "LICENSE-FILE" } });
  assert.match(words(el), /Your license is active\./);
});

test("a code that could not be checked here says what to do, and offers the file", async () => {
  const { el } = await open({}, { file: "LICENSE-FILE", act: async () => { throw Object.assign(new Error("x"), { name: "NotAvailableError" }); } });
  type(el, "lcode", CODE); press(el, "Activate"); await flush();
  assert.match(words(el), /Your code could not be checked\. Try again, or add your license as a file\./);
  assert.ok(pressables(el).some((b) => b.dataset.a === "lic-file"));
});

test("on a real Space the step reads and writes the license capabilities", () => {
  assert.equal(maps.get!["start.license"]!.cap, "license.status");
  assert.equal(maps.get!["start.whoami"]!.cap, "identity.whoami");
  assert.equal(maps.act!["start.license-activate"]!.cap, "license.activate");
  assert.equal(maps.act!["start.license-install"]!.cap, "license.install");
});
