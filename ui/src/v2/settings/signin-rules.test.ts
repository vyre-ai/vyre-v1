// Who may sign in: the ways in, the two safety rules, the GitHub app and single sign-on.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { mfaPrerequisite } from "./signin-rules.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 28, 20, 0);
const POLICY = { allowPassword: true, allowGithub: false, requireSso: false, secondFactor: "off" };
const CAPS = { currentHasSecondFactor: true, github: true, newMemberMfaEnrollment: true, ownerHasSecondFactor: true, password: true, sso: ["google"] };
const GH = { callbackUrl: "https://v.example/auth/github/callback", createUrl: "https://github.com/settings/applications/new", secretSet: false, source: "none" };
const ADMIN = { roles: ["rol_admin"], permissions: ["policy.manage"] };
const OWNER = { roles: ["rol_owner"], permissions: ["policy.manage"] };

async function security(over: Record<string, unknown> = {}) {
  const server = { policy: { ...POLICY } as Record<string, unknown>, rules: { "vault.open_after_provider_sign_in": true, "sharing.public_links": "admins" } as Record<string, unknown>, providers: [] as Record<string, unknown>[], github: { ...GH } as Record<string, unknown> };
  const data: Record<string, unknown> = {
    "settings.whoami": OWNER,
    "session.space": { kind: "team" },
    "mysignin.space": { kind: "team", role: "member" },
    "settings.people": { principals: [{ id: "usr_1", name: "Priya", roles: [] }] },
    "srules.policy": () => ({ policy: { ...server.policy }, capabilities: CAPS }),
    "srules.rules": (i: { kind: string }) => ({ policies: Object.entries(server.rules).filter(([k]) => k.startsWith(i.kind)).map(([key, value]) => ({ key, scope: "space", value })) }),
    "srules.github": () => ({ github: { ...server.github } }),
    "srules.sso": () => ({ providers: server.providers }),
    ...over,
  };
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=security"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  const done: { a: string; i: Dyn }[] = [];
  (k.ctx.data as { act: unknown }).act = async (a: string, i: Dyn) => {
    done.push({ a, i });
    if (a === "srules.policy-set") server.policy = i.policy;
    if (a === "srules.rule-set") server.rules[i.key] = i.value;
    if (a === "srules.github-set") server.github = { ...GH, clientId: i.clientId, secretSet: true, source: "space" };
    if (a === "srules.github-clear") server.github = { ...GH };
    if (a === "srules.sso-set") server.providers = [i.provider];
    if (a === "srules.sso-remove") server.providers = [];
    if (a === "srules.folder-make") return { folder: { id: "fld_1" } };
    if (a === "srules.item-put") return { item: { id: "itm_1", handle: "vault://itm_1" } };
    if (a === "srules.sso-test") return { ok: true, detail: "Keys read." };
    return {};
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const acted = (a: string) => done.filter((x) => x.a === a).map((x) => x.i);
  return { el, k, server, done, acted };
}
async function settle() { for (let i = 0; i < 8; i++) await flush(); }
const drawn = (el: { innerHTML: string }) => el.innerHTML;

test("nothing is shown to a person who may not manage policy, or in a Personal Space", async () => {
  for (const over of [{ "settings.whoami": { roles: ["rol_member"], permissions: [] } }, { "session.space": { kind: "personal" } }]) {
    const { el } = await security(over);
    assert.ok(!words(el).includes("Who may sign in"), words(el));
  }
});

test("a change is reviewed before it is applied, and read back", async () => {
  const { el, acted } = await security();
  press(el, "Require it", 1);
  press(el, "rule-review");
  assert.ok(words(el).includes("an authenticator is required for everyone"), words(el));
  assert.equal(acted("srules.policy-set").length, 0);
  press(el, "rule-yes");
  await settle();
  assert.deepEqual(acted("srules.policy-set"), [{ policy: { ...POLICY, secondFactor: "required" } }]);
  assert.ok(words(el).includes("Sign-in rules saved."), words(el));
});

test("only the owner is offered a way to lower a requirement", async () => {
  const required = { "srules.policy": { policy: { ...POLICY, secondFactor: "required", requireSso: true }, capabilities: CAPS } };
  const admin = await security({ ...required, "settings.whoami": ADMIN });
  for (const id of ["mfa:off", "sso:off"]) assert.ok(!drawn(admin.el).includes(`data-id="${id}"`), id);
  assert.ok(words(admin.el).includes("Only the Space owner can lower sign-in requirements."));
  const owner = await security(required);
  for (const id of ["mfa:off", "sso:off"]) assert.ok(drawn(owner.el).includes(`data-id="${id}"`), id);
});

test("an authenticator is not offered as required until it can be", () => {
  assert.match(mfaPrerequisite(null), /not reported/);
  assert.match(mfaPrerequisite({}), /owner must set up/);
  assert.match(mfaPrerequisite({ ownerHasSecondFactor: true }), /your own authenticator/);
  assert.match(mfaPrerequisite({ ownerHasSecondFactor: true, currentHasSecondFactor: true }), /cannot enroll/);
  assert.equal(mfaPrerequisite(CAPS), "");
});

test("the two safety rules ask first and send exactly what was chosen", async () => {
  const { el, acted } = await security();
  press(el, "Turn off", 2);
  assert.ok(words(el).includes("Every member's saved key on this server is deleted"), words(el));
  press(el, "rule-yes");
  await settle();
  press(el, "Nobody");
  assert.ok(words(el).includes("Existing links remain unchanged."), words(el));
  press(el, "rule-yes");
  await settle();
  assert.deepEqual(acted("srules.rule-set"), [
    { key: "vault.open_after_provider_sign_in", scope: "space", value: false },
    { key: "sharing.public_links", scope: "space", value: "off" },
  ]);
  assert.ok(words(el).includes("Public-link policy saved."), words(el));
});

test("who changed a rule is read for that rule", async () => {
  const asked: unknown[] = [];
  const { el } = await security({ "srules.log": (i: unknown) => { asked.push(i); return { rows: [{ id: "a1", actor: { id: "usr_1", kind: "person" }, at: AT }] }; } });
  press(el, "Show who changed this");
  await settle();
  assert.deepEqual(asked, [{ target: { kind: "policy", id: "sign_in" }, limit: 50 }]);
  assert.ok(words(el).includes("Priya changed this"), words(el));
});

test("the GitHub app secret is sent once and never drawn, and forgetting asks first", async () => {
  const { el, acted } = await security();
  type(el, "rule-gh-id", "Iv1.abc");
  type(el, "rule-gh-secret", "s3cret-value");
  press(el, "rule-gh-save");
  assert.ok(!drawn(el).includes("s3cret-value"));
  await settle();
  assert.deepEqual(acted("srules.github-set"), [{ clientId: "Iv1.abc", clientSecret: "s3cret-value" }]);
  assert.ok(!drawn(el).includes("s3cret-value"));
  assert.ok(words(el).includes("GitHub app saved."), words(el));
  press(el, "Forget the GitHub app");
  assert.equal(acted("srules.github-clear").length, 0);
  press(el, "rule-gh-yes");
  await settle();
  assert.deepEqual(acted("srules.github-clear"), [{}]);
});

test("a refused save never shows the secret", async () => {
  const { el, k } = await security();
  (k.ctx.data as { act: unknown }).act = async () => { throw { code: "validation.bad_input", sentence: "Bad secret s3cret-value" }; };
  type(el, "rule-gh-id", "Iv1.abc");
  type(el, "rule-gh-secret", "s3cret-value");
  press(el, "rule-gh-save");
  await settle();
  assert.ok(words(el).includes("The GitHub app was not saved."), words(el));
  assert.ok(!drawn(el).includes("s3cret-value"));
});

test("single sign-on keeps the secret in the Vault, restricted, then saves the provider by its handle", async () => {
  const { el, done, acted } = await security({ "srules.vault-items": { items: [] }, "srules.vault-folders": { folders: [] } });
  press(el, "Set up Microsoft");
  type(el, "rule-sso-id", "app-1");
  type(el, "rule-sso-secret", "top-secret");
  type(el, "rule-sso-domain", "firm.com");
  type(el, "rule-sso-tenant", "common");
  press(el, "rule-sso-save");
  await settle();
  assert.equal(done.length, 0);
  assert.ok(words(el).includes("needs the Tenant ID"), words(el));
  type(el, "rule-sso-tenant", "AAAAAAAA-1111-2222-3333-444444444444");
  press(el, "rule-sso-save");
  await settle();
  assert.deepEqual(done.map((x) => x.a), ["srules.folder-make", "srules.label", "srules.item-put", "srules.label", "srules.sso-set"]);
  assert.deepEqual(acted("srules.label"), [{ resource: { type: "vault_folder", id: "fld_1" }, label: "restricted" }, { resource: { type: "vault_item", id: "itm_1" }, label: "restricted" }]);
  const put = acted("srules.item-put")[0];
  assert.deepEqual({ ...put, idempotencyKey: "" }, { folderId: "fld_1", name: "Sso_Microsoft_Secret", kind: "other", fields: [{ key: "client_secret", value: "top-secret", secret: true }], spaceOnly: true, idempotencyKey: "" });
  assert.deepEqual(acted("srules.sso-set"), [{ provider: { key: "microsoft", title: "Microsoft", issuer: "https://login.microsoftonline.com/aaaaaaaa-1111-2222-3333-444444444444/v2.0", clientId: "app-1", clientSecretHandle: "vault://itm_1", enabled: true, domainHint: "firm.com" } }]);
  assert.ok(!drawn(el).includes("top-secret"));
  assert.ok(words(el).includes("Microsoft sign-in saved."), words(el));
  press(el, "Test Microsoft");
  await settle();
  assert.ok(words(el).includes("The test passed. Keys read."), words(el));
  press(el, "Remove Microsoft");
  assert.equal(acted("srules.sso-remove").length, 0);
  press(el, "rule-gh-yes");
  await settle();
  assert.deepEqual(acted("srules.sso-remove"), [{ key: "microsoft" }]);
});

test("a Vault that cannot be listed stops the save, so nothing is made twice", async () => {
  const { el, done } = await security();
  press(el, "Set up Google");
  type(el, "rule-sso-id", "app-1");
  type(el, "rule-sso-secret", "top-secret");
  type(el, "rule-sso-domain", "firm.com");
  press(el, "rule-sso-save");
  await settle();
  assert.equal(done.length, 0);
  assert.ok(words(el).includes("Google sign-in was not saved."), words(el));
});

test("sign-in rules go through the sign-in capabilities", () => {
  assert.equal(maps.get?.["srules.policy"]?.cap, "members.sign_in_policy.get");
  assert.equal(maps.act?.["srules.policy-set"]?.cap, "members.sign_in_policy.set");
  assert.equal(maps.act?.["srules.rule-set"]?.cap, "access.policies.set");
  assert.equal(maps.act?.["srules.sso-set"]?.cap, "members.sso.set");
  assert.equal(maps.act?.["srules.github-set"]?.cap, "members.sign_in_github.set");
});
