// The protections in the sign-in parts that the page around them would hide: each part is made with a plain stand-in that draws everything raw and redraws nothing.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { partSignin } from "./signin.ts";
import { partSigninDevices } from "./signin-devices.ts";
import { partSigninRules } from "./signin-rules.ts";
import { makeProviders } from "./signin-providers.ts";
import type { Part } from "./own-parts.ts";
import { flush } from "./test-dom.ts";

function fake(answers: Record<string, unknown> = {}) {
  const asked: string[] = [], acts: { a: string; i: unknown }[] = [];
  const c: Part = {
    ask: async (q) => { asked.push(q); return structuredClone(answers[q]) as Dyn; },
    act: async (a, i) => { acts.push({ a, i }); return {} as Dyn; },
    redraw: () => {},
    nonce: () => "n",
    fmtAt: () => "then",
    L: (html) => `<p>${html}</p>`,
    pw: (label, a, attrs = "") => `<button data-a="${a}" ${attrs}>${label}</button>`,
    btn: (label, a, attrs = "") => `<button data-a="${a}" ${attrs}>${label}</button>`,
    inp: (key, placeholder, value, type = "text") => `<input type="${type}" data-in="${key}" placeholder="${placeholder}" value="${value}">`,
  };
  return { c, asked, acts };
}

async function devices(id: string, name: string, role = "member") {
  const part = partSigninDevices.make(fake({
    "mydevices.list": { devices: [{ id, name: "Phone" }] }, "mydevices.security": {}, "mydevices.space": { kind: "team", role, name },
  }).c);
  await part.load();
  return part;
}

test("the device id is escaped in the page", async () => {
  const html = (await devices('d"><b>x', "Acme")).html();
  assert.ok(!html.includes("<b>x"), html);
  assert.ok(html.includes('data-id="d&quot;&gt;&lt;b&gt;x"'), html);
});

test("the space name is escaped: offering to leave, confirming, having left, and for an owner", async () => {
  const name = "<b>Acme</b>";
  const safe = (html: string): void => { assert.ok(!html.includes("<b>"), html); assert.ok(html.includes("&lt;b&gt;Acme"), html); };
  const member = await devices("d1", name);
  safe(member.html());
  member.press("askleave", "");
  safe(member.html());
  member.press("leave", "");
  await flush();
  safe(member.html());
  safe((await devices("d1", name, "owner")).html());
});

const GH = { callbackUrl: "https://v.example/auth/github/callback", secretSet: false, source: "none" };

async function providers(createUrl: string) {
  const p = makeProviders(fake({ "srules.github": { github: { ...GH, createUrl } }, "srules.sso": { providers: [] } }).c);
  await p.load();
  return p;
}

test("the GitHub create-app link is drawn only for a safe https address", async () => {
  assert.ok((await providers("https://github.com/new")).html().includes('href="https://github.com/new"'));
  for (const bad of ["javascript:alert(1)", "http://github.example/new", "https://user:pass@github.example/new"]) {
    const html = (await providers(bad)).html();
    assert.ok(!html.includes("<a "), `${bad} :: ${html}`);
  }
});

test("a typed client secret is never drawn back, for GitHub or single sign-on", async () => {
  const p = await providers("https://github.com/new");
  const hidden = (key: string): void => {
    const html = p.html();
    assert.ok(!html.includes("typed-secret"), html);
    const field = new RegExp(`<input[^>]*data-in="${key}"[^>]*>`).exec(html)?.[0] ?? "";
    assert.ok(field.includes('type="password"') && field.includes('value=""'), `${key} :: ${field}`);
  };
  p.input("gh-secret", "typed-secret");
  hidden("rule-gh-secret");
  p.press("sso-edit", "google");
  p.input("sso-secret", "typed-secret");
  hidden("rule-sso-secret");
});

async function password() {
  const f = fake({ "mysignin.security": { passkeys: [], passwordChangedAt: 0, totp: false }, "mysignin.options": { secondFactorRequired: false, sso: [] }, "mysignin.space": { kind: "team", role: "member" } });
  const part = partSignin.make(f.c);
  await part.load();
  part.press("open", "pw");
  // The two new ones differ, so nothing is ever sent.
  part.input("cur", "current password");
  part.input("next", "new password 1");
  part.input("again", "new password 2");
  return part;
}

test("drawing the page again forgets what was typed", async () => {
  const part = await password();
  part.html();
  part.press("pwsave", "");
  const html = part.html();
  assert.ok(html.includes("Enter your current password."), html);
});

test("pressing the password button forgets what was typed, before any redraw", async () => {
  const part = await password();
  part.press("pwsave", "");
  part.press("pwsave", "");
  const html = part.html();
  assert.ok(html.includes("Enter your current password."), html);
});

test("a person who is shown no rules can press none of them", async () => {
  const f = fake({ "settings.whoami": { roles: ["rol_member"], permissions: [] }, "session.space": { kind: "team" } });
  const part = partSigninRules.make(f.c);
  await part.load();
  part.input("gh-id", "Iv1.forged");
  part.input("gh-secret", "forged-secret");
  part.press("gh-save", "");
  part.press("log", "sign_in");
  await flush();
  assert.deepEqual(f.acts, []);
  assert.ok(!f.asked.includes("srules.log"), f.asked.join());
});
