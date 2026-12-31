// Sign-in on the Security page: what is sent, what is asked first, and that no secret is drawn, read with a get, or kept.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { makeBundle, openBundle, openWithRecovery } from "../../../../client/src/crypto/keys.ts";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, press, pressables, type, words, type FakeEl } from "./test-dom.ts";

const OLD = "old password 1", NEW = "new password 2";
const made = await makeBundle(OLD, "AAAA-BBBB-CCCC-DDDD");
const KEYS = { personKeyByPassword: made.personKeyByPassword, personKeyByRecovery: made.personKeyByRecovery, publicKey: made.publicKey, privateKeyWrapped: made.privateKeyWrapped, spaceKeys: [] };
const SEC = { passkeys: ["Laptop <key>"], passwordChangedAt: Date.UTC(2026, 11, 1), totp: false, github: "maya" };
const OPTS = { secondFactorRequired: true, sso: [], fingerprint: "x", github: false, name: "x", password: true };
const APP = { configured: false, redirectUri: "https://v.example/cb" };

type Fail = Record<string, string | undefined>;
async function page(over: Record<string, unknown> = {}, fail: Fail = {}, extra: Record<string, unknown> = {}) {
  const el = fakeEl(), gets: unknown[] = [];
  const answers: Record<string, unknown> = {
    "mysignin.security": SEC, "mysignin.options": OPTS, "mysignin.space": { kind: "team", role: "admin", name: "Acme" }, "mysignin.keys": { keys: KEYS },
    "mysignin.google": APP, "mysignin.microsoft": null, "mysignin.folders": { folders: [] }, ...over,
  };
  const k = fakeCtx(answers, { view: "settings", start: ["still", "page=security"], ...extra });
  const get = k.ctx.data.get.bind(k.ctx.data);
  const data = k.ctx.data as unknown as { get: unknown; act: unknown };
  data.get = async (q: string, i?: unknown) => { gets.push([q, i]); return get(q as never, i as never); };
  data.act = async (a: string, input?: unknown) => {
    k.acts.push({ a, input });
    if (fail[a]) { const code = fail[a]; if (code === "validation.duplicate") delete fail[a]; throw Object.assign(new Error(`server says ${JSON.stringify(input)}`), { code }); }
    if (a === "mysignin.totp-begin") return { enrolmentId: "enr_1", setupUri: "otpauth://totp/x?secret=ABC" };
    if (a === "mysignin.folder") return { folder: { id: "fld_new" } };
    if (a === "mysignin.item") return { item: { handle: "#Google_Handle" } };
    return undefined;
  };
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await until(() => words(el).includes("Recovery code"));
  return { el, k, gets };
}
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 2000 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(done(), "timed out");
}
const acted = (k: { acts: { a: string; input: unknown }[] }, name: string) => k.acts.filter((x) => x.a === name).map((a) => a.input as Record<string, Dyn>);
const open = (el: FakeEl, id: string): void => {
  const b = pressables(el).find((x) => x.dataset.a === "sec-open" && x.dataset.id === id)!;
  assert.ok(b, `no opener ${id}`);
  for (const f of el._l["click"]!) f({ target: b });
};
const typePw = (el: FakeEl, cur: string, next: string, again: string): void => { type(el, "sec-cur", cur); type(el, "sec-next", next); type(el, "sec-again", again); };

test("says the state: password date, passkeys, second factor, single sign-on, GitHub; data is escaped", async () => {
  const { el } = await page();
  const t = words(el);
  for (const s of ["Password. Changed", "Authenticator app. Not set up.", "Laptop <key>", "Second factor: Required by your Space's admins. Set up an authenticator app.", "Single sign-on: off.", "connected as @maya", "Google sign-in. Not set up."]) assert.ok(t.includes(s), `${s} :: ${t}`);
  assert.ok(!el.innerHTML.includes("<key>"));
  assert.ok(!t.includes("Microsoft sign-in"), "a provider whose status is not read is not listed");
});

test("a member of a team Space is offered no sign-in app setup, and it is not even read", async () => {
  const { el, gets } = await page({ "mysignin.space": { kind: "team", role: "member", name: "Acme" } });
  assert.ok(!words(el).includes("Google sign-in"));
  assert.ok(!gets.some((g) => (g as string[])[0] === "mysignin.google"));
});

test("password change needs the current one, 8 characters and a match, and keeps nothing typed", async () => {
  const { el, k } = await page();
  open(el, "pw");
  for (const [cur, next, again, say] of [["", NEW, NEW, "Enter your current password."], [OLD, "short", "short", "8 characters"], [OLD, NEW, `${NEW}x`, "not the same"]] as const) {
    typePw(el, cur, next, again);
    press(el, "sec-pwsave");
    await flush();
    assert.ok(words(el).includes(say), words(el));
  }
  press(el, "sec-pwsave");
  await flush();
  assert.ok(words(el).includes("Enter your current password."), "what was typed before is gone");
  assert.equal(k.acts.length, 0);
});

test("password change rewraps the keys here and sends them; nothing secret is read, drawn or kept", async () => {
  const { el, k, gets } = await page();
  open(el, "pw");
  typePw(el, OLD, NEW, NEW);
  press(el, "sec-pwsave");
  await until(() => words(el).includes("Password saved."));
  const [sent] = acted(k, "mysignin.password");
  assert.deepEqual(Object.keys(sent!), ["currentPassword", "newPassword", "keys"]);
  assert.equal(sent!.currentPassword, OLD);
  assert.equal(sent!.newPassword, NEW);
  assert.equal(sent!.keys.personKeyByRecovery, KEYS.personKeyByRecovery);
  assert.equal(sent!.keys.privateKeyWrapped, KEYS.privateKeyWrapped);
  assert.deepEqual((await openBundle(NEW, sent!.keys)).personKey, made.personKey);
  for (const secret of [OLD, NEW]) assert.ok(!JSON.stringify(gets).includes(secret) && !el.innerHTML.includes(secret));
});

test("a wrong current password sends nothing and says so in plain words", async () => {
  const { el, k } = await page();
  open(el, "pw");
  typePw(el, "wrong password", NEW, NEW);
  press(el, "sec-pwsave");
  await until(() => words(el).includes("Couldn't change your password."));
  assert.equal(k.acts.length, 0);
});

test("a server refusal never shows the server's words, which could repeat what was typed", async () => {
  const { el } = await page({}, { "mysignin.password": "validation.bad_input" });
  open(el, "pw");
  typePw(el, OLD, NEW, NEW);
  press(el, "sec-pwsave");
  await until(() => words(el).includes("Couldn't change your password."));
  assert.ok(!el.innerHTML.includes(OLD) && !el.innerHTML.includes("server says"));
});

test("a new recovery code asks for the password, is sent only sealed, shows once, copies, saves, and needs I saved it", async () => {
  const copied: string[] = [], files: { name: string; text: Promise<string> }[] = [];
  const g = globalThis as unknown as { document?: unknown };
  const realUrl = URL.createObjectURL;
  let blob: Blob | undefined;
  URL.createObjectURL = (b) => { blob = b as Blob; return "blob:x"; };
  const a = { href: "", download: "", click() { files.push({ name: this.download, text: blob!.text() }); } };
  g.document = { createElement: () => a };
  try {
    const { el, k, gets } = await page({}, {}, { copy: async (t: string) => void copied.push(t) });
    open(el, "rec");
    assert.ok(words(el).includes("stops working in this Space"));
    press(el, "sec-recmake");
    await flush();
    assert.equal(k.acts.length, 0, "no password, no new code");
    assert.ok(words(el).includes("Enter your password."), words(el));
    type(el, "sec-recpw", OLD);
    press(el, "sec-recmake");
    await until(() => words(el).includes("shown only now"));
    const code = /[A-Z2-9]{4}(-[A-Z2-9]{4}){3}/.exec(words(el))![0];
    const [sent] = acted(k, "mysignin.recovery");
    assert.deepEqual(Object.keys(sent!), ["personKeyByRecovery"]);
    assert.deepEqual((await openWithRecovery(code, { ...KEYS, ...sent } as never)).personKey, made.personKey);
    assert.ok(!JSON.stringify([gets, k.acts]).includes(code), "the code itself is never sent");
    press(el, "Copy");
    press(el, "Save as a file");
    assert.deepEqual(copied, [code]);
    assert.equal(files[0]!.name, "vyre-recovery-code.txt");
    assert.equal(await files[0]!.text, `Vyre recovery code\n${code}\n`);
    press(el, "Done");
    assert.ok(words(el).includes(code), "Done does nothing before I saved it");
    press(el, "I saved it");
    press(el, "Done");
    assert.ok(!el.innerHTML.includes(code));
    assert.ok(words(el).includes("Make new code"));
  } finally {
    delete g.document;
    URL.createObjectURL = realUrl;
  }
});

test("a wrong password makes no new code and saves nothing", async () => {
  const { el, k } = await page();
  open(el, "rec");
  type(el, "sec-recpw", "wrong password");
  press(el, "sec-recmake");
  await until(() => words(el).includes("Your current code still works."));
  assert.equal(k.acts.length, 0);
});

test("the authenticator app is set up with a confirmed six-digit code", async () => {
  const { el, k } = await page();
  open(el, "totpon");
  press(el, "Create setup code");
  await until(() => words(el).includes("otpauth://"));
  type(el, "sec-totp", "12ab");
  press(el, "sec-totpconfirm");
  await flush();
  assert.equal(acted(k, "mysignin.totp-confirm").length, 0);
  type(el, "sec-totp", "123456");
  press(el, "sec-totpconfirm");
  await until(() => words(el).includes("Authenticator app is on."));
  assert.deepEqual(acted(k, "mysignin.totp-confirm"), [{ enrolmentId: "enr_1", code: "123456" }]);
  assert.ok(!el.innerHTML.includes("otpauth://"));
});

test("cancel drops the setup address", async () => {
  const { el } = await page();
  open(el, "totpon");
  press(el, "Create setup code");
  await until(() => words(el).includes("otpauth://"));
  press(el, "Cancel");
  open(el, "totpon");
  assert.ok(!el.innerHTML.includes("otpauth://"));
});

test("removing the authenticator app needs the current password and says what follows", async () => {
  const { el, k } = await page({ "mysignin.security": { ...SEC, totp: true } });
  open(el, "totpoff");
  assert.ok(words(el).includes("This Space requires a second factor"));
  press(el, "sec-totpoff");
  await flush();
  assert.equal(k.acts.length, 0);
  type(el, "sec-offpw", OLD);
  press(el, "sec-totpoff");
  await until(() => words(el).includes("turned off"));
  assert.deepEqual(acted(k, "mysignin.totp-remove"), [{ password: OLD }]);
  assert.ok(!el.innerHTML.includes(OLD));
});

test("a sign-in app is filed in the Apps folder, the next name on a clash, then set", async () => {
  const { el, k, gets } = await page({}, { "mysignin.item": "validation.duplicate" });
  open(el, "google");
  type(el, "sec-id", " cid ");
  press(el, "sec-appsave");
  await flush();
  assert.equal(k.acts.length, 0, "no secret, nothing saved");
  type(el, "sec-secret", " shh-secret ");
  press(el, "sec-appsave");
  await until(() => words(el).includes("Sign-in app set."));
  assert.equal(acted(k, "mysignin.folder")[0]!.name, "Apps");
  const items = acted(k, "mysignin.item");
  assert.deepEqual(items.map((i) => i.name), ["Google_Sign_In", "Google_Sign_In_2"]);
  assert.equal(items[1]!.folderId, "fld_new");
  assert.deepEqual(items[1]!.fields, [{ key: "client_id", value: "cid", secret: false }, { key: "client_secret", value: "shh-secret", secret: true }]);
  assert.deepEqual(acted(k, "mysignin.google-set"), [{ vaultItem: "#Google_Handle" }]);
  assert.ok(!el.innerHTML.includes("shh-secret") && !JSON.stringify(gets).includes("shh-secret"));
});

test("an existing Apps folder is reused, and an unread folder list files nothing", async () => {
  const have = await page({ "mysignin.folders": { folders: [{ id: "fld_1", name: "Apps" }] } });
  for (const p of [have, await page({ "mysignin.folders": null })]) {
    open(p.el, "google");
    type(p.el, "sec-id", "cid");
    type(p.el, "sec-secret", "shh");
    press(p.el, "sec-appsave");
    await until(() => /Sign-in app set|could not be saved/.test(words(p.el)));
    assert.equal(acted(p.k, "mysignin.folder").length, 0);
  }
  assert.equal(acted(have.k, "mysignin.item")[0]!.folderId, "fld_1");
});

test("the maps name the real capabilities", () => {
  assert.equal(maps.act!["mysignin.password"]!.cap, "identity.change_password");
  assert.equal(maps.act!["mysignin.item"]!.cap, "vault.item.put");
  assert.equal(maps.get!["mysignin.keys"]!.cap, "identity.keys_get");
});
