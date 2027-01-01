// The Team page on a real company: invite, change a role, remove. Each press goes to the server's own call, and only a person it lets do it sees the button.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";
import { maps } from "./live.ts";
import { inviteLink } from "./people-words.ts";

const ROLES = { roles: [{ id: "rol_owner", name: "Owner", holders: 1 }, { id: "rol_admin", name: "Admin", holders: 0 }, { id: "rol_member", name: "Member", holders: 1 }, { id: "rol_guest", name: "Guest", holders: 0 }] };
const PEOPLE = { principals: [
  { id: "usr_o", kind: "person", name: "Olive Ray", status: "active", roles: ["rol_owner"] },
  { id: "usr_b", kind: "person", name: "Ben Cole", status: "active", roles: ["rol_member"] },
] };
const me = (id: string, permissions: string[]) => ({ principal: { kind: "person", id }, permissions });
const OWNER = me("usr_o", ["members.invite", "members.remove", "access.manage"]);
const PREVIEW = { items: [
  { kind: "projects", count: 2, defaultAction: "reassign", options: ["reassign", "retain"] },
  { kind: "routines", count: 1, defaultAction: "pause", options: ["pause", "reassign"] },
  { kind: "files", count: 0, defaultAction: "reassign", options: ["reassign"] },
  { kind: "vault_mine", count: 3, defaultAction: "export", options: ["export", "delete"] },
], exportUntil: Date.UTC(2027, 0, 16), pausesPrivateAgents: 1 };

async function open(whoami: unknown, over: Record<string, unknown> = {}, act: (a: string, input: unknown) => unknown = () => ({}), older?: unknown) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.people": PEOPLE, "settings.roles": ROLES, "settings.whoami": whoami, "settings.invites": { invites: [] }, "settings.removal": PREVIEW, "settings.agents": { principals: [] }, ...over }, { view: "settings", start: ["still", "page=members"] });
  if (older) (k.ctx as { older?: unknown }).older = older;
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a, input); };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush(); await flush();
  const sent = () => k.acts.filter((x) => x.a.startsWith("settings.") && x.a !== "settings.page").map((x) => [x.a, x.input]);
  return { el, sent, ...k };
}
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
const can = (el: ReturnType<typeof fakeEl>, a: string) => pressables(el).some((b) => b.dataset.a === a);

test("an owner sees Invite, a role to change and Remove; nobody can touch the owner or themselves", async () => {
  const { el } = await open(OWNER);
  const text = words(el);
  assert.ok(!/not available yet\. Teams|Inviting, removing/.test(text), text);
  assert.ok(text.includes("Olive Ray is the Owner."), text);
  assert.ok(text.includes("Ben Cole is a Member"), text);
  assert.ok(can(el, "tm-invite"));
  assert.equal(pressables(el).filter((b) => b.dataset.a === "tm-rm").length, 1, "only Ben can be removed");
  assert.equal(pressables(el).filter((b) => b.dataset.a === "menu" && b.dataset.m?.startsWith("tmrole-")).length, 1);
});

test("a member who may do none of it sees the people and no buttons", async () => {
  const { el } = await open(me("usr_b", []));
  assert.ok(words(el).includes("Olive Ray is the Owner."), words(el));
  assert.ok(!can(el, "tm-invite"));
  assert.ok(!can(el, "tm-rm"));
  assert.ok(!pressables(el).some((b) => b.dataset.m?.startsWith("tmrole-")));
});

test("an invite is made for the email and role picked, and its link is shown once to copy", async () => {
  const o = await open(OWNER, {}, (a) => (a === "settings.invite" ? { link: "https://vyre.example/v2/join/AB-CD#fp=1", id: "inv_1" } : {}));
  press(o.el, "tm-invite");
  type(o.el, "tmmail", " bea@harbor.example ");
  press(o.el, "tm-make");
  await settle();
  const [name, input] = o.sent()[0] as [string, { email: string; role: string; expiresInDays: number; idempotencyKey: string }];
  assert.equal(name, "settings.invite");
  assert.equal(input.email, "bea@harbor.example");
  assert.equal(input.role, "rol_member");
  assert.equal(input.expiresInDays, 7);
  assert.ok(input.idempotencyKey);
  assert.ok(words(o.el).includes("https://vyre.example/v2/join/AB-CD#fp=1"), words(o.el));
});

test("a refused invite says why and makes no link", async () => {
  const o = await open(OWNER, {}, () => { throw new DataError("Your plan has no free seat.", "license.seats"); });
  press(o.el, "tm-invite");
  press(o.el, "tm-make");
  await settle();
  assert.ok(words(o.el).includes("Not invited. Your plan has no free seat."), words(o.el));
});

test("an open link with no email is called a link to join, not an invited person", async () => {
  const invites = { invites: [{ id: "inv_8", role: "rol_member", expiresAt: Date.UTC(2026, 11, 30) }] };
  const o = await open(OWNER, { "settings.invites": invites });
  assert.match(words(o.el), /A link to join( as Member)? works until /);
  assert.ok(!/A link is invited/.test(words(o.el)));
});

test("an open invite can be taken back, after saying what happens", async () => {
  const invites = { invites: [{ id: "inv_9", email: "cal@harbor.example", role: "rol_member", expiresAt: Date.UTC(2026, 11, 30) }] };
  const o = await open(OWNER, { "settings.invites": invites });
  assert.ok(words(o.el).includes("cal@harbor.example"), words(o.el));
  press(o.el, "tm-back");
  assert.ok(words(o.el).includes("The link stops working."), words(o.el));
  assert.deepEqual(o.sent(), []);
  press(o.el, "tm-backgo");
  await settle();
  assert.deepEqual(o.sent(), [["settings.invite-revoke", { inviteId: "inv_9" }]]);
});

test("a new role is given before the old one is taken, and what it allows is said", async () => {
  const o = await open(OWNER);
  press(o.el, "menu");
  press(o.el, "rol_admin");
  await settle();
  assert.deepEqual(o.sent(), [
    ["settings.role-assign", { subject: { kind: "person", id: "usr_b" }, roleId: "rol_admin" }],
    ["settings.role-unassign", { subject: { kind: "person", id: "usr_b" }, roleId: "rol_member" }],
  ]);
  assert.ok(words(o.el).includes("Ben Cole is now an Admin. Manages members"), words(o.el));
});

test("a refused role keeps the old one and says so", async () => {
  const o = await open(OWNER, {}, () => { throw new DataError("Your role does not allow that.", "permission.role_lacks_permission"); });
  press(o.el, "menu");
  press(o.el, "rol_admin");
  await settle();
  assert.equal(o.sent().length, 1);
  assert.ok(words(o.el).includes("Ben Cole is a Member"), words(o.el));
  assert.ok(words(o.el).includes("The role was not changed."), words(o.el));
});

test("removing says what happens to what they own, and sends the server's own plan", async () => {
  const o = await open(OWNER);
  press(o.el, "tm-rm");
  await settle();
  const text = words(o.el);
  assert.ok(text.includes("2 projects go to you"), text);
  assert.ok(text.includes("1 routine pauses"), text);
  assert.ok(text.includes("1 private agent of theirs pauses"), text);
  assert.ok(!/take out|taken out/.test(text), "nothing promises a removed person can still take things out: " + text);
  assert.deepEqual(o.sent(), [], "nothing is done before the yes");
  press(o.el, "tm-rmgo");
  await settle();
  assert.deepEqual(o.sent(), [["settings.person-remove", { personId: "usr_b", plan: [{ kind: "projects", action: "reassign", to: "usr_o" }, { kind: "routines", action: "pause" }, { kind: "files", action: "reassign", to: "usr_o" }, { kind: "vault_mine", action: "export" }] }]]);
  assert.ok(words(o.el).includes("Ben Cole is removed."), words(o.el));
});

test("a chosen colleague who is removed meanwhile is let go: what the page says is what the next press sends", async () => {
  const bob = { id: "usr_c", kind: "person", name: "Bob Ng", status: "active", roles: ["rol_member"] };
  const people = { principals: [...PEOPLE.principals, bob] };
  let refuse = true;
  const o = await open(OWNER, { "settings.people": people }, (a) => {
    if (a !== "settings.person-remove" || !refuse) return {};
    refuse = false;
    bob.status = "removed";
    throw new DataError("files must go to an active member.", "invalid");
  });
  press(o.el, "tm-rm");
  await settle();
  press(o.el, "you");
  press(o.el, "usr_c");
  assert.ok(words(o.el).includes("2 projects go to Bob Ng"), words(o.el));
  press(o.el, "tm-rmgo");
  await settle();
  assert.ok(words(o.el).includes("2 projects go to you"), words(o.el));
  press(o.el, "tm-rmgo");
  await settle();
  const last = o.sent().at(-1) as [string, { plan: { to?: string }[] }];
  assert.deepEqual(last[1].plan.map((i) => i.to).filter(Boolean), ["usr_o", "usr_o"]);
});

test("the link a person is sent opens 2.0 on the Space's own address, by the scheme this page was reached by", () => {
  assert.equal(inviteLink("https://localhost:4100/join/AB-CD#fp=9", "http://localhost:4100"), "http://localhost:4100/v2/join/AB-CD#fp=9");
  assert.equal(inviteLink("https://harbor.example/join/AB-CD#fp=9", "https://harbor.example"), "https://harbor.example/v2/join/AB-CD#fp=9");
  assert.equal(inviteLink("https://box.example/join#c=1", "https://box.example"), "https://box.example/join#c=1", "a relay link is left as the server made it");
});

test("the page's names are the server's own calls", () => {
  const cap = (n: string) => (maps.get?.[n] ?? maps.act?.[n])?.cap;
  assert.deepEqual(["settings.whoami", "settings.invites", "settings.removal"].map(cap), ["identity.whoami", "members.invites.list", "members.remove_preview"]);
  assert.deepEqual(["settings.invite", "settings.invite-revoke", "settings.role-assign", "settings.role-unassign", "settings.person-remove"].map(cap), ["members.invites.create", "members.invites.revoke", "access.roles.assign", "access.roles.unassign", "members.remove"]);
});

/** A people list that reads back what the role calls did, so a test sees what the server would say next. */
function held(roles: string[], fail: (a: string) => boolean = () => false) {
  const ben = { id: "usr_b", kind: "person", name: "Ben Cole", status: "active", roles: [...roles] };
  const people = () => structuredClone({ principals: [PEOPLE.principals[0], ben] });
  const act = (a: string, input: unknown) => {
    if (fail(a)) throw new DataError("Vyre could not be reached.", "network");
    const { roleId } = input as { roleId: string };
    if (a === "settings.role-assign") ben.roles.push(roleId);
    if (a === "settings.role-unassign") ben.roles.splice(ben.roles.indexOf(roleId), 1);
    return {};
  };
  return { ben, over: { "settings.people": people }, act };
}

test("a person holding two roles is shown with both, and choosing one leaves only that one", async () => {
  const s = held(["rol_admin", "rol_member"]);
  const o = await open(OWNER, s.over, s.act);
  assert.ok(words(o.el).includes("Ben Cole is an Admin and a Member"), words(o.el));
  press(o.el, "menu");
  press(o.el, "rol_member");
  await settle();
  assert.deepEqual(s.ben.roles, ["rol_member"]);
});

test("a role change that stops half way says the person has both, and choosing again finishes it", async () => {
  let down = true;
  const s = held(["rol_admin"], (a) => down && a === "settings.role-unassign");
  const o = await open(OWNER, s.over, s.act);
  press(o.el, "menu");
  press(o.el, "rol_member");
  await settle();
  assert.ok(words(o.el).includes("Ben Cole now has both Admin and Member. Choose the role again."), words(o.el));
  assert.ok(!words(o.el).includes("The role was not changed."), words(o.el));
  down = false;
  press(o.el, "menu");
  press(o.el, "rol_member");
  await settle();
  assert.deepEqual(s.ben.roles, ["rol_member"]);
});

test("a new invite link stays while another invite is taken back, and when Invite is pressed again", async () => {
  const invites = { invites: [{ id: "inv_9", email: "cal@harbor.example", role: "rol_member", expiresAt: Date.UTC(2026, 11, 30) }] };
  const o = await open(OWNER, { "settings.invites": invites }, (a) => (a === "settings.invite" ? { link: "https://vyre.example/v2/join/NEW", id: "inv_new" } : {}));
  press(o.el, "tm-invite");
  press(o.el, "tm-make");
  await settle();
  press(o.el, "tm-back");
  press(o.el, "tm-backgo");
  await settle();
  assert.ok(words(o.el).includes("/v2/join/NEW"), words(o.el));
  press(o.el, "tm-invite");
  assert.ok(words(o.el).includes("/v2/join/NEW"), words(o.el));
});

test("taking back the invite just made takes its link off the page", async () => {
  const invites = { invites: [{ id: "inv_new", role: "rol_member", expiresAt: Date.UTC(2026, 11, 30) }] };
  const o = await open(OWNER, { "settings.invites": invites }, (a) => (a === "settings.invite" ? { link: "https://vyre.example/v2/join/NEW", id: "inv_new" } : {}));
  press(o.el, "tm-invite");
  press(o.el, "tm-make");
  await settle();
  press(o.el, "tm-back");
  press(o.el, "tm-backgo");
  await settle();
  assert.ok(!words(o.el).includes("/v2/join/NEW"), words(o.el));
});

test("people and open invites past the first page are all shown", async () => {
  const paged = (key: string, one: unknown, two: unknown) => (i: unknown) => ((i as { cursor?: string } | undefined)?.cursor === "500" ? { [key]: [two] } : { [key]: [one], next: "500" });
  const inv = (id: string, email: string) => ({ id, email, role: "rol_member", expiresAt: Date.UTC(2026, 11, 30) });
  const o = await open(OWNER, {
    "settings.people": paged("principals", PEOPLE.principals[0], { ...PEOPLE.principals[1], name: "Zed Last" }),
    "settings.invites": paged("invites", inv("inv_1", "first@harbor.example"), inv("inv_2", "last@harbor.example")),
  });
  assert.ok(words(o.el).includes("Zed Last"), words(o.el));
  assert.ok(words(o.el).includes("last@harbor.example"), words(o.el));
});

test("a role the page does not know is not guessed", async () => {
  const o = await open(me("usr_b", []), { "settings.roles": null });
  assert.ok(words(o.el).includes("Ben Cole"), words(o.el));
  assert.ok(!/Ben Cole is|Ben *[(]/.test(words(o.el)), words(o.el));
});

test("a mistyped email is named, and nothing is sent", async () => {
  const o = await open(OWNER);
  press(o.el, "tm-invite");
  type(o.el, "tmmail", "not an email");
  press(o.el, "tm-make");
  await settle();
  assert.ok(words(o.el).includes("Not invited. That email address is not right."), words(o.el));
  assert.deepEqual(o.sent(), []);
});

test("the lists ask for as many as the server gives, and go on from where it stopped", () => {
  for (const n of ["settings.people", "settings.invites"]) {
    const input = maps.get![n]!.input!;
    assert.equal((input(undefined) as { limit: number }).limit, 500);
    assert.equal((input({ cursor: "500" }) as { cursor: string }).cursor, "500");
  }
});

test("the person inviting is shown the code the new person is asked to match", async () => {
  const o = await open(OWNER, {}, (a) => (a === "settings.invite" ? { link: "https://vyre.example/v2/join/AB-CD#fp=560069B024a67c66", id: "inv_1" } : {}));
  press(o.el, "tm-invite");
  press(o.el, "tm-make");
  await settle();
  assert.ok(words(o.el).includes("5600 69b0 24a6 7c66"), words(o.el));
});

test("with no license the invite line says so and offers the code, before anything is made", async () => {
  for (const state of ["none", "lapsed", "free"]) {
    const { el, sent } = await open(OWNER, { "settings.license": { state } });
    assert.ok(words(el).includes("To add another person, this workspace needs a license."), words(el));
    assert.ok(can(el, "tm-license"));
    assert.ok(!can(el, "tm-invite"));
    assert.deepEqual(sent(), []);
  }
});

test("the button opens General with the field for the code", async () => {
  // an owner reaches the older Workspace page too, which is what lets the page offer the code
  const { el } = await open(OWNER, { "settings.license": { state: "none" } }, undefined, () => () => {});
  press(el, "tm-license");
  await settle();
  assert.match(el.innerHTML, /data-in="liccode"/);
});

test("a license, one that is in its last days, or one that could not be read leaves inviting as it was", async () => {
  for (const state of ["active", "grace", "dev", null]) {
    const { el } = await open(OWNER, { "settings.license": state ? { state } : null });
    assert.ok(can(el, "tm-invite"), String(state));
    assert.ok(!words(el).includes("needs a license"), String(state));
  }
});

test("a window already showing Settings moves to the members when Team is asked for, also a second time", async () => {
  const el = fakeEl();
  const k = fakeCtx({ "settings.people": PEOPLE, "settings.roles": ROLES, "settings.whoami": OWNER, "settings.invites": { invites: [] }, "settings.agents": { principals: [] } }, { view: "home", start: ["still"] });
  const s = mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  for (const round of [1, 2]) {
    s.update({ view: "team" });
    await settle();
    assert.ok(words(el).includes("Ben Cole is a Member"), round + ": " + words(el));
    s.update({ id: "home" } as never);
  }
});

test("a colleague's devices are listed, and one is signed out only after a second press", async () => {
  const o = await open(OWNER, { "settings.devices": { devices: [{ id: "dev_1", name: "Ben's phone", location: "Phuket" }, { id: "dev_old", name: "Old laptop", revokedAt: 1 }] } });
  press(o.el, "tm-acc-open");
  await settle();
  assert.ok(words(o.el).includes("Ben's phone"), words(o.el));
  assert.ok(!words(o.el).includes("Old laptop"), "a signed out device is not listed");
  press(o.el, "tm-acc-out");
  assert.deepEqual(o.sent(), [], "nothing is sent before the second press");
  press(o.el, "tm-acc-outgo");
  await settle();
  assert.deepEqual(o.sent()[0], ["settings.device-revoke", { deviceId: "dev_1" }]);
});

test("a reset code is made only after its cost is shown", async () => {
  const o = await open(OWNER, { "settings.devices": { devices: [] }, "settings.reset-preview": { hasRecoveryCode: true, losses: [{ kind: "private_chats", count: 2 }] } },
    (a) => (a === "settings.reset-start" ? { resetCode: "RESET-CODE-1", expiresAt: Date.UTC(2027, 0, 2) } : {}));
  press(o.el, "tm-acc-open");
  await settle();
  press(o.el, "tm-acc-reset");
  await settle();
  assert.ok(words(o.el).includes("2 private chats may stay unreadable for good."), words(o.el));
  assert.deepEqual(o.sent(), []);
  press(o.el, "tm-acc-resetgo");
  await settle();
  assert.equal(o.sent()[0]![0], "settings.reset-start");
  assert.ok(words(o.el).includes("RESET-CODE-1"), words(o.el));
  press(o.el, "tm-acc-x");
  assert.ok(!words(o.el).includes("RESET-CODE-1"));
});

test("somebody who may not manage access sees no sign-in word", async () => {
  const { el } = await open(me("usr_b", []));
  assert.ok(!can(el, "tm-acc-open"));
});

test("Access on a colleague says whether they can see or change a project, in plain words", async () => {
  const step = { ok: true, text: "grant grt_1 (view)" };
  const o = await open(OWNER, {
    "settings.check-projects": { projects: [{ projectId: "prj_1", title: "Spring fair" }] },
    "settings.check": (i: { action: { level: string } }) => ({ decision: i.action.level === "view" ? { effect: "allow", reason: "ok", steps: [step] } : { effect: "deny", reason: "role_lacks_permission", steps: [] } }),
  });
  press(o.el, "tm-why-open");
  await settle();
  press(o.el, "tm-why-pick");
  await settle();
  const text = words(o.el);
  assert.ok(text.includes("Ben Cole can see Spring fair, but not change it."), text);
  assert.ok(text.includes("It is shared with them. To change it: their role does not allow it."), text);
  assert.ok(!text.includes("grt_1"), text);
});

test("someone with no way in is said to have none, and a check that fails says so", async () => {
  let fail = false;
  const o = await open(OWNER, {
    "settings.check-projects": { projects: [{ projectId: "prj_1", title: "Spring fair" }] },
    "settings.check": () => (fail ? null : { decision: { effect: "deny", reason: "no_grant", steps: [] } }),
  });
  press(o.el, "tm-why-open");
  await settle();
  press(o.el, "tm-why-pick");
  await settle();
  assert.ok(words(o.el).includes("Ben Cole cannot open Spring fair. It has not been shared with them."), words(o.el));
  fail = true;
  press(o.el, "tm-why-pick");
  await settle();
  assert.ok(words(o.el).includes("The check could not be made."), words(o.el));
});

test("extra access is given with an end date, listed without what a role wrote, and taken back after a second yes", async () => {
  let held = [{ id: "gnt_hand", resource: { type: "project", id: "prj_1" }, level: "edit", conditions: { expiresAt: Date.UTC(2027, 0, 7) } }, { id: "gnt_role", resource: { type: "space", id: "spc_1" }, level: "view", source: "everyone", conditions: {} }] as { id: string }[];
  const o = await open(OWNER, {
    "settings.check-projects": { projects: [{ projectId: "prj_1", title: "Spring fair" }] },
    "settings.grants": () => ({ grants: held }),
    "settings.check": { decision: { effect: "deny", reason: "no_grant", steps: [] } },
  }, (a) => {
    if (a === "settings.share") return { grant: { id: "gnt_new" } };
    if (a === "settings.unshare") { held = held.filter((g) => g.id !== "gnt_hand"); return { revoked: 1 }; }
    return {};
  });
  press(o.el, "tm-why-open");
  await settle();
  let text = words(o.el);
  assert.ok(/Spring fair: can change it, until /.test(text), text);
  assert.ok(!text.includes("The whole workspace"), text);
  press(o.el, "tm-why-pick");
  await settle();
  press(o.el, "tm-why-give");
  await settle();
  const input = o.sent().find(([a]) => a === "settings.share")![1] as { resource: unknown; subject: unknown; level: string; conditions?: { expiresAt: number }; idempotencyKey: string };
  assert.deepEqual(input.resource, { type: "project", id: "prj_1" });
  assert.deepEqual(input.subject, { kind: "person", id: "usr_b" });
  assert.equal(input.level, "view");
  assert.ok(input.conditions!.expiresAt > 0 && input.idempotencyKey);
  press(o.el, "tm-why-take");
  assert.ok(words(o.el).includes("Take this back from Ben Cole?"), words(o.el));
  assert.ok(!o.sent().some(([a]) => a === "settings.unshare"), "nothing is taken back on the first press");
  press(o.el, "tm-why-takego");
  await settle();
  assert.deepEqual(o.sent().find(([a]) => a === "settings.unshare")![1], { grantId: "gnt_hand" });
  text = words(o.el);
  assert.ok(text.includes("Ben Cole has no extra access beyond their role."), text);
});

test("a gift that waits for approval says nothing changed", async () => {
  const o = await open(OWNER, {
    "settings.check-projects": { projects: [{ projectId: "prj_1", title: "Spring fair" }] },
    "settings.grants": { grants: [] },
    "settings.check": { decision: { effect: "deny", reason: "no_grant", steps: [] } },
  }, () => ({ held: true }));
  press(o.el, "tm-why-open");
  await settle();
  press(o.el, "tm-why-pick");
  await settle();
  press(o.el, "tm-why-give");
  await settle();
  assert.ok(words(o.el).includes("Sent for approval. Nothing has changed yet."), words(o.el));
});
