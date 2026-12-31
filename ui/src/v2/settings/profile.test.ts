// Your profile on the real Settings page: what is read, the exact input of every write, verification, and what is left out.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { click, fakeCtx, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";
import type { FakeEl } from "./test-dom.ts";

const rows = (over: Record<string, unknown> = {}) => ({
  rows: Object.entries({
    "profile.display_name": "Ada <b>", "profile.handle": "ada", "profile.title": "Lead", "profile.pronouns": "", "profile.public_phone": "",
    "profile.contact": { email: "ada@example.test", phone: "+100" }, "profile.photo": "fil_a1", "profile.timezone": "UTC",
    "profile.working_hours": { days: [1, 2], from: "09:00", to: "17:00" }, ...over,
  }).map(([key, value]) => ({ key, value })),
});
const DATA = {
  "profile.settings": rows(),
  "profile.who": { name: "Ada Account", roles: ["rol_1"] },
  "profile.roles": { roles: [{ id: "rol_1", name: "Admin" }] },
  "profile.spaces": { spaces: [{ id: "s", active: true, kind: "team" }] },
  "profile.contact": { email: { verified: false, canVerify: true }, phone: { verified: true, canVerify: true } },
};

async function open(data: Record<string, unknown> = DATA) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=profile"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  return { el, k };
}
const tap = async (el: FakeEl, a: string, id?: string) => {
  const b = pressables(el).find((x) => x.dataset.a === a && (id === undefined || x.dataset.id === id));
  assert.ok(b, `nothing to press for ${a} ${id ?? ""}`);
  click(el, b);
  await flush();
  await flush();
};
const acted = (k: { acts: { a: string; input: unknown }[] }) => k.acts.filter((x) => x.a.startsWith("profile."));

test("every name has its capability and exact input", () => {
  const got = (n: string) => [maps.get?.[n]?.cap, maps.get?.[n]?.input?.({})];
  assert.deepEqual(got("profile.settings"), ["settings.list", { scope: "person" }]);
  assert.deepEqual(got("profile.who"), ["identity.whoami", {}]);
  assert.deepEqual(got("profile.roles"), ["access.roles.list", { limit: 500 }]);
  assert.deepEqual(got("profile.spaces"), ["spaces.mine", {}]);
  assert.deepEqual(got("profile.contact"), ["settings.contact.status", {}]);
  assert.equal(maps.act?.["profile.set"]?.cap, "settings.set");
  assert.equal(maps.act?.["profile.verify-start"]?.cap, "settings.contact.verify_start");
  assert.equal(maps.act?.["profile.verify-confirm"]?.cap, "settings.contact.verify_confirm");
});

test("shows the profile, escaped, with role and verification", async () => {
  const { el } = await open();
  const w = words(el);
  assert.match(w, /@ada · Admin · Lead/);
  assert.match(w, /Email: ada@example\.test\. Not verified\./);
  assert.match(w, /Phone: \+100\. Verified\./);
  assert.match(w, /Working hours: Mon, Tue, 09:00 to 17:00\./);
  assert.ok(!el.innerHTML.includes("Ada <b>"));
});

test("a Personal Space shows no role, and a failed read offers to try again", async () => {
  const a = await open({ ...DATA, "profile.spaces": { spaces: [{ active: true, kind: "personal" }] } });
  assert.match(words(a.el), /@ada · Lead/);
  const b = await open({});
  assert.match(words(b.el), /Your profile could not be read\. Try again/);
});

test("changes a name, a handle, a contact and the hours with the exact input", async () => {
  const { el, k } = await open();
  await tap(el, "prof-edit", "name");
  type(el, "prof-value", " Ada L ");
  await tap(el, "prof-save");
  await tap(el, "prof-edit", "handle");
  type(el, "prof-value", "No Good");
  await tap(el, "prof-save");
  assert.match(words(el), /Use 2 to 32 small letters/);
  type(el, "prof-value", "ada.l");
  await tap(el, "prof-save");
  await tap(el, "prof-edit", "phone");
  type(el, "prof-value", "");
  await tap(el, "prof-save");
  await tap(el, "prof-edit", "hours");
  await tap(el, "prof-day", "1");
  await tap(el, "prof-day", "5");
  type(el, "prof-to", "16:30");
  await tap(el, "prof-save");
  assert.deepEqual(acted(k).map((x) => x.input), [
    { key: "profile.display_name", value: "Ada L" },
    { key: "profile.handle", value: "ada.l" },
    { key: "profile.contact", value: { email: "ada@example.test" } },
    { key: "profile.working_hours", value: { days: [2, 5], from: "09:00", to: "16:30" } },
  ]);
});

test("refuses a time zone that does not exist, then saves a real one", async () => {
  const { el, k } = await open();
  await tap(el, "prof-edit", "zone");
  type(el, "prof-value", "Nowhere/Nothing");
  await tap(el, "prof-save");
  assert.equal(acted(k).length, 0);
  type(el, "prof-value", "Europe/Paris");
  await tap(el, "prof-save");
  assert.deepEqual(acted(k)[0]!.input, { key: "profile.timezone", value: "Europe/Paris" });
});

test("sends a code and confirms it, and a refusal says why", async () => {
  const { el, k } = await open();
  await tap(el, "prof-verify", "email");
  assert.match(words(el), /We sent a 6-digit code to that address\./);
  type(el, "prof-code", " 123456 ");
  await tap(el, "prof-confirm");
  assert.deepEqual(acted(k), [
    { a: "profile.verify-start", input: { channel: "email" } },
    { a: "profile.verify-confirm", input: { channel: "email", code: "123456" } },
  ]);
  k.ctx.data.act = async () => { throw new Error("Wait an hour before another code."); };
  await tap(el, "prof-verify", "email");
  assert.match(words(el), /Wait an hour before another code\./);
});

test("removes the photo and puts it back with Undo", async () => {
  const data = { ...DATA, "profile.settings": rows() as unknown };
  let photo: unknown = "fil_a1";
  data["profile.settings"] = () => rows({ "profile.photo": photo });
  const { el, k } = await open(data);
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); photo = (input as { value: unknown }).value; return undefined; };
  press(el, "Remove");
  await flush();
  await flush();
  press(el, "Undo");
  await flush();
  await flush();
  assert.deepEqual(acted(k).map((x) => x.input), [{ key: "profile.photo", value: null }, { key: "profile.photo", value: "fil_a1" }]);
  assert.match(words(el), /Photo: added\./);
});

test("choosing a photo keeps it in the personal folder and sets it", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const input = { type: "", accept: "", onchange: null as null | (() => void), oncancel: null, files: [{ name: "me.png", type: "image/png", size: 3, arrayBuffer: async () => bytes.buffer }], click() { this.onchange?.(); } };
  const g = globalThis as { document?: unknown };
  const before = g.document;
  const { el, k } = await open({ ...DATA, "profile.settings": rows({ "profile.photo": "" }), "profile.tree": { roots: [{ key: "personal", folderId: "fol_1" }] } });
  const act = k.ctx.data.act;
  k.ctx.data.act = async (a: string, i: unknown) => { const r = await act(a, i); return a === "profile.photo-file" ? { file: { fileId: "fil_new" } } : r; };
  g.document = { createElement: () => input };
  try {
    await tap(el, "prof-photo");
    await flush();
  } finally {
    g.document = before;
  }
  const [made, set] = acted(k);
  assert.equal(made?.a, "profile.photo-file");
  assert.deepEqual({ ...(made?.input as object), idempotencyKey: 0 }, { folderId: "fol_1", name: "me.png", mime: "image/png", content: { base64: "AQID" }, idempotencyKey: 0 });
  assert.deepEqual(set, { a: "profile.set", input: { key: "profile.photo", value: "fil_new" } });
});
