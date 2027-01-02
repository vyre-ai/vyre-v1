// Teams on the Team page: a team opens to who is in it, a press moves a name in or out, and only a person who manages access sees a way to change one.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";
import { maps } from "./live.ts";

const PEOPLE = { principals: [{ id: "usr_b", kind: "person", name: "Ben Cole", status: "active", roles: [] }, { id: "usr_c", kind: "person", name: "Cal Day", status: "active", roles: [] }] };
const TEAMS = { groups: [{ id: "grp_f", name: "Finance", builtIn: false, members: [{ kind: "person", id: "usr_b" }], managers: [] }] };

async function open(permissions: string[] = ["access.manage"], act: (a: string) => unknown = () => ({})) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.people": PEOPLE, "settings.roles": { roles: [] }, "settings.teams": TEAMS, "settings.whoami": { principal: { kind: "person", id: "usr_o" }, permissions }, "settings.invites": { invites: [] }, "settings.agents": { principals: [] } }, { view: "settings", start: ["still", "page=members"] });
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a); };
  mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };
  await settle();
  const sent = () => k.acts.filter((x) => x.a.startsWith("settings.team")).map((x) => [x.a, x.input]);
  const can = (a: string) => pressables(el).some((b) => b.dataset.a === a);
  return { el, sent, settle, can };
}

test("a press on a name moves that person in or out of the team", async () => {
  const o = await open();
  press(o.el, "Finance");
  press(o.el, "Cal Day");
  await o.settle();
  press(o.el, "Ben Cole");
  await o.settle();
  assert.deepEqual(o.sent(), [
    ["settings.team-add", { groupId: "grp_f", member: { kind: "person", id: "usr_c" } }],
    ["settings.team-remove", { groupId: "grp_f", member: { kind: "person", id: "usr_b" } }],
  ]);
});

test("a new team is made by name, and a refusal says why", async () => {
  const o = await open(["access.manage"], () => { throw new DataError("A team with that name exists.", "conflict"); });
  press(o.el, "Make a team");
  type(o.el, "tgname", " Finance ");
  press(o.el, "Make it");
  await o.settle();
  const [name, input] = o.sent()[0] as [string, { name: string; idempotencyKey: string }];
  assert.deepEqual([name, input.name], ["settings.team-create", "Finance"]);
  assert.ok(input.idempotencyKey);
  assert.ok(words(o.el).includes("Not made. A team with that name exists."), words(o.el));
});

test("deleting a team says what stops, and waits for the yes", async () => {
  const o = await open();
  press(o.el, "Finance");
  press(o.el, "Delete this team");
  assert.ok(words(o.el).includes("stops being shared with it"), words(o.el));
  assert.deepEqual(o.sent(), []);
  press(o.el, "Delete it");
  await o.settle();
  assert.deepEqual(o.sent(), [["settings.team-delete", { groupId: "grp_f" }]]);
});

test("someone who does not manage access sees who is in a team and cannot change it", async () => {
  const o = await open([]);
  press(o.el, "Finance");
  assert.ok(words(o.el).includes("In Finance: Ben Cole."), words(o.el));
  for (const a of ["tg-move", "tg-add", "tg-del", "tg-rename", "tg-leading"]) assert.ok(!o.can(a), a);
});

test("a team is renamed and a person is made its manager", async () => {
  const o = await open();
  press(o.el, "Finance");
  press(o.el, "Rename this team");
  type(o.el, "tgname", " Money ");
  press(o.el, "Save the name");
  await o.settle();
  press(o.el, "Choose managers");
  press(o.el, "tg-lead", 1);
  await o.settle();
  assert.deepEqual(o.sent(), [
    ["settings.team-update", { groupId: "grp_f", name: "Money" }],
    ["settings.team-update", { groupId: "grp_f", managers: [{ kind: "person", id: "usr_c" }] }],
  ]);
});

test("a hostile name of a team or a person stays text", async () => {
  const el = fakeEl();
  const k = fakeCtx({ "settings.people": { principals: [{ id: "usr_b", kind: "person", name: `<img src=x>`, status: "active", roles: [] }] }, "settings.roles": { roles: [] }, "settings.teams": { groups: [{ ...TEAMS.groups[0], name: `<img src=y>` }] }, "settings.whoami": { principal: { kind: "person", id: "usr_o" }, permissions: ["access.manage"] }, "settings.invites": { invites: [] }, "settings.agents": { principals: [] } }, { view: "settings", start: ["still", "page=members"] });
  mount(el as unknown as HTMLElement, k.ctx);
  for (let i = 0; i < 8; i++) await flush();
  press(el, "tg-open", 0);
  press(el, "Choose managers");
  assert.ok(!el.innerHTML.includes("<img"), el.innerHTML);
});

test("the team calls are the server's own", () => {
  assert.equal(maps.get?.["settings.teams"]?.cap, "access.groups.list");
  assert.deepEqual(["settings.team-create", "settings.team-add", "settings.team-remove", "settings.team-delete"].map((n) => maps.act?.[n]?.cap), ["access.groups.create", "access.groups.add_member", "access.groups.remove_member", "access.groups.delete"]);
});
