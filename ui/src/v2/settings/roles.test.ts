// Who may do what, on the Team page: a role opens in place and says what it allows; a change is looked at before it is saved; only a person who manages access sees a way to change anything.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";
import { maps } from "./live.ts";
import { applyOverlay, emptySettings } from "./overlay.ts";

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

async function page(roles: unknown, people: unknown, agents: unknown = { principals: [] }) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.people": people, "settings.roles": roles, "settings.whoami": me([]), "settings.invites": { invites: [] }, "settings.agents": agents }, { view: "settings", start: ["still", "page=members"] });
  mount(el as unknown as HTMLElement, k.ctx);
  for (let i = 0; i < 8; i++) await flush();
  return el;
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
  for (const a of ["rl-flip", "rl-copy", "rl-del", "rl-look", "rl-rename", "rl-clear", "rl-bots"]) assert.ok(!o.can(a), a);
});

test("a role your company made is renamed, widened only after a yes, and closed to agents; a hostile name stays text", async () => {
  const o = await open();
  press(o.el, "rl-open", 1);
  press(o.el, "Rename this role");
  type(o.el, "rlname", " Money ");
  press(o.el, "Save the name");
  await o.settle();
  press(o.el, "Restricted");
  assert.equal(o.sent().length, 1);
  press(o.el, "rl-clearyes");
  await o.settle();
  press(o.el, "rl-bots");
  await o.settle();
  assert.deepEqual(o.sent(), [
    ["settings.role-update", { roleId: "rol_fin", name: "Money" }],
    ["settings.role-update", { roleId: "rol_fin", clearance: "restricted" }],
    ["settings.role-update", { roleId: "rol_fin", assignableToAgents: false }],
  ]);
  const el = await page({ roles: [role("rol_x", `<img src=x>`, false, [], 0)] }, PEOPLE);
  press(el, "rl-open", 0);
  assert.ok(!el.innerHTML.includes("<img"), el.innerHTML);
});

test("the role calls are the server's own", () => {
  assert.deepEqual(["settings.role-preview", "settings.role-apply", "settings.role-create", "settings.role-delete"].map((n) => maps.act?.[n]?.cap), ["access.roles.preview", "access.roles.apply", "access.roles.create", "access.roles.delete"]);
});

test("somebody who holds two built-in roles is counted once, under the highest; the server's count of the rest stays", async () => {
  const roles = { roles: [role("rol_member", "Member", true, [], 1), role("rol_owner", "Owner", true, [], 1)] };
  const people = { principals: [{ id: "usr_o", kind: "person", name: "Olive Ray", status: "active", roles: ["rol_member", "rol_owner"] }] };
  const el = await page(roles, people);
  assert.match(words(el), /Member[^.]*\.[^.]*Nobody has it\./);
  assert.match(words(el), /Owner[^.]*\.[^.]*1 person has it\./);
});

test("others keep their count, an agent counts once, and a role the company made is counted as the server says", async () => {
  const roles = { roles: [role("rol_developer", "Developer", true, [], 2), role("rol_fin", "Finance", false, [], 1), role("rol_member", "Member", true, [], 3)] };
  const people = { principals: [{ id: "usr_o", kind: "person", name: "Olive Ray", status: "active", roles: ["rol_member", "rol_developer", "rol_fin"] }, { id: "usr_b", kind: "person", name: "Ben Cole", status: "active", roles: ["rol_member"] }] };
  const agents = { principals: [{ id: "agt_m", kind: "agent", name: "Mira", status: "active", roles: ["rol_member", "rol_developer"] }] };
  const text = words(await page(roles, people, agents));
  assert.match(text, /remove people\. 2 people have it\./);
  assert.match(text, /Finance[^.]*\.[^.]*1 person has it\./);
  assert.match(text, /Member[^.]*\.[^.]*1 person has it\./);
});


test("a person's role label is the highest they hold, not the first they were given", () => {
  const base = applyOverlay(emptySettings() as never, {
    people: { principals: [{ id: "usr_o", name: "Olive Ray", roles: ["rol_member", "rol_admin"] }] },
    roles: { roles: [{ id: "rol_member", name: "Member" }, { id: "rol_admin", name: "Admin" }] },
  });
  assert.equal(base.PEOPLE[0]?.[3], "Admin");
});

test("a role says people and agents apart, so an agent that is a member does not read as a second person", async () => {
  const roles = { roles: [{ ...role("rol_owner", "Owner", true, [], 1), agents: 0 }, { ...role("rol_member", "Member", true, [], 1), agents: 1 }, { ...role("rol_guest", "Guest", true, [], 4), agents: 3 }] };
  const el = await page(roles, { principals: [{ id: "u1", name: "Olivia", roles: ["rol_owner"] }] }, { principals: [{ id: "a1", name: "Dex", roles: ["rol_member"] }] });
  const said = words(el);
  assert.ok(said.includes("1 agent has it."), said);
  assert.ok(said.includes("1 person and 3 agents have it."), said);
  assert.ok(said.includes("1 person has it."), said);
});

test("an agent with two built-in roles leaves both the total and the agent number of the lower one", async () => {
  const roles = { roles: [{ ...role("rol_developer", "Developer", true, [], 3), agents: 2 }, { ...role("rol_member", "Member", true, [], 4), agents: 2 }] };
  const people = { principals: [{ id: "u1", name: "Olive", roles: ["rol_developer", "rol_member"] }, { id: "u2", name: "Ben", roles: ["rol_member"] }] };
  const agents = { principals: [{ id: "a1", name: "Mira", roles: ["rol_member", "rol_developer"] }, { id: "a2", name: "Dex", roles: ["rol_developer"] }] };
  const said = words(await page(roles, people, agents));
  assert.match(said, /remove people\. 1 person and 2 agents have it\./);
  // of Member: Olive and Mira are said under Developer, so Ben is left, and one agent the lists do not name
  assert.match(said, /share\. 1 person and 1 agent have it\./);
});
