// The Space's own GitHub app: who sees it, what "Create one for us" posts, and what happens when GitHub sends the person back.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { captureGithubReturn, hasGithubReturn } from "./github-return.ts";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const OWNER = { roles: ["rol_owner"], permissions: ["connectors.manage"] };
const NONE = { github: { source: "none", secretSet: false } };
const SPACE = { github: { source: "space", secretSet: true, clientId: "Iv1" } };

async function page(answers: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx({
    "settings.whoami": OWNER,
    "settings.github": { connected: false },
    "ghapp.sign": NONE,
    "ghapp.ci": {},
    ...answers,
  }, { view: "settings", start: ["still", "page=integrations"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  const done: { a: string; i: Dyn }[] = [];
  (k.ctx.data as { act: unknown }).act = async (a: string, i: Dyn) => { done.push({ a, i }); return a === "ghapp.create" ? { manifest: { name: "x" }, postUrl: "https://github.com/organizations/acme/settings/apps/new?state=s" } : {}; };
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const acted = (a: string) => done.filter((x) => x.a === a).map((x) => x.i);
  return { el, acted };
}
async function settle() { for (let i = 0; i < 12; i++) await flush(); }

test("creating one posts the description to GitHub", async () => {
  const posted: { action: string; value: string }[] = [];
  const g = globalThis as { document?: unknown };
  const before = g.document;
  const { el, acted } = await page({});
  const field = { type: "", name: "", value: "" };
  g.document = {
    createElement: (t: string) => (t === "input" ? field : { method: "", action: "", appendChild() {}, submit(this: { action: string }) { posted.push({ action: this.action, value: field.value }); } }),
    body: { appendChild() {} },
  };
  try {
    type(el, "ghapp-org", "acme");
    press(el, "Create one for us");
    await settle();
  } finally { g.document = before; }
  assert.deepEqual(acted("ghapp.create"), [{ org: "acme" }]);
  assert.deepEqual(posted, [{ action: "https://github.com/organizations/acme/settings/apps/new?state=s", value: '{"name":"x"}' }]);
});

test("GitHub's return finishes the app once, and shows where it is installed", async () => {
  const g = globalThis as { location?: unknown; history?: unknown };
  const before = g.location;
  g.location = { hash: "#github_app_code=abc12345&github_app_state=ffff", pathname: "/v2/w/settings", search: "" };
  try { captureGithubReturn(); } finally { g.location = before; }
  assert.ok(hasGithubReturn());
  const { el, acted } = await page({ "ghapp.sign": SPACE, "ghapp.app": { id: 1, slug: "acme-app", name: "Acme <app>" }, "ghapp.installs": { installations: [{ id: 7, account: "acme", repositorySelection: "all" }] } });
  assert.deepEqual(acted("ghapp.complete"), [{ code: "abc12345", state: "ffff", idempotencyKey: "ffff" }]);
  assert.ok(words(el).includes("acme: all repositories."), words(el));
  assert.ok(!el.innerHTML.includes("Acme <app>"));
  assert.ok(!hasGithubReturn());
});

test("someone who does not manage connections sees nothing of it", async () => {
  const { el } = await page({ "settings.whoami": { roles: [], permissions: [] } });
  assert.ok(!words(el).includes("The Space's GitHub app"));
});
