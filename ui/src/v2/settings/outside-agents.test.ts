// Agents from other programs, on the Team page.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const TOKEN = "vy_secret_code_1";
const BOT = { id: "act_1", name: "Build bot", owner: "usr_1", by: "Priya", provider: "openai", roles: ["rol_member"], status: "active", engineerMcp: false };
const ROLES = { roles: [{ id: "rol_owner", name: "Owner" }, { id: "rol_member", name: "Member" }] };

async function page(data: Record<string, unknown>, copy?: (t: string) => Promise<void>) {
  const el = fakeEl();
  const k = fakeCtx({ "outag.list": [BOT], "outag.roles": ROLES, "settings.whoami": { permissions: ["access.manage"] }, "outag.can": { permissions: ["files.write"] }, ...data }, { view: "settings", start: ["still", "page=members"] });
  if (copy) Object.assign(k.ctx, { copy });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush(); await flush();
  return { el, k };
}

test("a new agent gets a connection code that is copied, not drawn, and is gone after Done", async () => {
  const copied: string[] = [];
  const { el, k } = await page({}, async (t) => { copied.push(t); });
  const sent: unknown[] = [];
  const act = k.ctx.data.act;
  k.ctx.data.act = async (a: string, i?: unknown) => { await act(a, i as never); if (a !== "outag.add") return undefined; sent.push(i); return { oneTimeToken: TOKEN, expiresAt: Date.UTC(2026, 11, 18) }; };
  press(el, "Connect a program");
  press(el, "Get the connection code");
  await flush();
  assert.ok(words(el).includes("Give it a name first."), words(el));
  type(el, "outag-name", "Codex");
  press(el, "Member");
  press(el, "Get the connection code");
  await flush(); await flush();
  assert.equal((sent[0] as { name: string }).name, "Codex");
  assert.deepEqual((sent[0] as { roleIds: string[] }).roleIds, ["rol_member"]);
  assert.ok(!el.innerHTML.includes(TOKEN), "the code is never drawn");
  press(el, "Copy the code");
  await flush();
  assert.deepEqual(copied, [TOKEN]);
  press(el, "Done");
  assert.ok(!words(el).includes("connection code for"), words(el));
});

test("the owner role is not offered, and taking access away asks first", async () => {
  const { el, k } = await page({});
  press(el, "Build bot");
  await flush();
  assert.ok(!words(el).includes("Owner"), words(el));
  press(el, "Take access away");
  assert.equal(k.acts.length, 0);
  press(el, "Take access away");
  await flush();
  assert.deepEqual(k.acts.at(-1), { a: "outag.take", input: { actorId: "act_1" } });
});

test("a person who may not manage access is offered nothing, and one refused the list sees no section", async () => {
  const seen = await page({ "settings.whoami": { permissions: [] } });
  assert.ok(!words(seen.el).includes("Connect a program"), words(seen.el));
  const none = await page({ "outag.list": () => Promise.reject(new Error("no")) });
  assert.ok(!words(none.el).includes("Agents from other programs"), words(none.el));
});
