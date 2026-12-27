// Who may do what, on the Team page: a role opens in place and says what it allows; a change is looked at before it is saved; only a person who manages access sees a way to change anything.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";
import { maps } from "./live.ts";

const role = (id: string, name: string, builtIn: boolean, permissions: string[], holders: number) => ({ id, name, builtIn, permissions, holders });
const ROLES = { roles: [role("rol_member", "Member", true, ["files.write"], 1), role("rol_fin", "Finance", false, ["ai.spend"], 0)] };
const PEOPLE = { principals: [{ id: "usr_b", kind: "person", name: "Ben Cole", status: "active", roles: ["rol_member"] }] };
const PREVIEW = { gains: [{ principal: { id: "usr_b" }, permission: "agents.create" }], losses: [], previewHash: "h1" };
const me = (permissions: string[]) => ({ principal: { kind: "person", id: "usr_o" }, permissions });

async function open(permissions: string[] = ["access.manage"], act: (a: string) => unknown = (a) => (a === "settings.role-preview" ? PREVIEW : {})) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.people": PEOPLE, "settings.roles": ROLES, "settings.whoami": me(permissions), "settings.invites": { invites: [] }, "settings.agents": { principals: [] } }, { view: "settings", start: ["still", "page=members"] });
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a); };
  mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };
  await settle();
  const sent = () => k.acts.filter((x) => x.a.startsWith("settings.role")).map((x) => [x.a, x.input]);
  const can = (a: string) => pressables(el).some((b) => b.dataset.a === a);
  return { el, sent, settle, can };
}

test("a role opens in place and says what it allows; a built-in one cannot be changed, only copied", async () => {
  const o = await open();
  assert.ok(!words(o.el).includes("Files:"), words(o.el));
  press(o.el, "rl-open", 0);
  assert.ok(words(o.el).includes("This role comes with Vyre and cannot be changed."), words(o.el));
  assert.match(words(o.el), /Files: /);
  assert.ok(!o.can("rl-flip"));
  assert.ok(!o.can("rl-del"));
  press(o.el, "Make a copy you can change");
  type(o.el, "rlname", " Lead ");
  press(o.el, "Make it");
  await o.settle();
  const [name, input] = o.sent()[0] as [string, { name: string; cloneFrom: string; idempotencyKey: string }];
  assert.deepEqual([name, input.name, input.cloneFrom], ["settings.role-create", "Lead", "rol_member"]);
  assert.ok(input.idempotencyKey);
});

test("a change says who gains before it is saved, and Save sends that same look back", async () => {
  const o = await open();
  press(o.el, "rl-open", 1);
  assert.ok(words(o.el).includes("Whoever has this role can also change what is shared with the whole company."), words(o.el));
  press(o.el, "Create agents");
  assert.deepEqual(o.sent(), []);
  press(o.el, "Review the change");
  await o.settle();
  assert.match(words(o.el), /Ben Cole would be able to: /);
  assert.deepEqual(o.sent(), [["settings.role-preview", { roleId: "rol_fin", permissions: ["agents.create", "ai.spend"] }]]);
  press(o.el, "Save the change");
  await o.settle();
  assert.deepEqual(o.sent()[1], ["settings.role-apply", { roleId: "rol_fin", permissions: ["agents.create", "ai.spend"], previewHash: "h1" }]);
});

test("a refused save says so and why, and keeps the change to look at again", async () => {
  const o = await open(["access.manage"], (a) => {
    if (a === "settings.role-apply") throw new DataError("The company changed since you looked.", "conflict");
    return PREVIEW;
  });
  press(o.el, "rl-open", 1);
  press(o.el, "Create agents");
  press(o.el, "Review the change");
  await o.settle();
  press(o.el, "Save the change");
  await o.settle();
  assert.ok(words(o.el).includes("Not saved. The company changed since you looked."), words(o.el));
  assert.ok(o.can("rl-look"));
});

test("a role nobody has can be deleted after a yes", async () => {
  const o = await open();
  press(o.el, "rl-open", 1);
  press(o.el, "Delete this role");
  assert.deepEqual(o.sent(), []);
  press(o.el, "Delete it");
  await o.settle();
  assert.deepEqual(o.sent(), [["settings.role-delete", { roleId: "rol_fin" }]]);
});

test("someone who does not manage access reads a role and has no way to change one", async () => {
  const o = await open([]);
  press(o.el, "rl-open", 1);
  assert.match(words(o.el), /AI: /);
  for (const a of ["rl-flip", "rl-copy", "rl-del", "rl-look"]) assert.ok(!o.can(a), a);
});

test("the role calls are the server's own", () => {
  assert.deepEqual(["settings.role-preview", "settings.role-apply", "settings.role-create", "settings.role-delete"].map((n) => maps.act?.[n]?.cap), ["access.roles.preview", "access.roles.apply", "access.roles.create", "access.roles.delete"]);
});
