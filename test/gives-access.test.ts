import assert from "node:assert/strict";
import test from "node:test";
import { registry } from "../generated/registry.ts";
import { accessGate, changesWhoOpens, letIn, liveAct, liveForOthers, PUTS_LIVE, putsLive, TAKES_AWAY } from "../host/src/gateway/gives-access.ts";
import type { CapabilityDef } from "../packages/contracts/src/types.ts";

const all = registry.capabilities as unknown as readonly CapabilityDef[];
const named = (n: string): CapabilityDef => all.find((c) => c.name === n) ?? assert.fail(`${n} is no longer an action`);
const none = (): undefined => undefined;

test("what lets somebody in or opens something counts by its own Gate, and what only takes away does not", () => {
  for (const n of ["files.share", "access.share", "channels.members.add", "threads.members.add", "projects.members.set", "access.groups.add_member", "access.roles.assign", "access.policies.set", "access.exceptions.remove", "files.move", "notes.share", "members.invites.guest", "forms.update"]) assert.equal(accessGate(named(n)), true, n);
  for (const n of [...TAKES_AWAY, "files.create", "goals.create", "files.delete"]) assert.equal(accessGate(named(n)), false, n);
  for (const n of PUTS_LIVE) named(n);
});

test("a site is asked about when what it shows, or who sees it, changes", () => {
  assert.equal(putsLive("sites.deploy", { siteId: "sit_a" }), true);
  for (const same of [{}, { name: "Shop" }, { limits: {} }, { access: "private" }, { autoDeploy: false }, { source: undefined }]) assert.equal(putsLive("sites.update", { siteId: "sit_a", ...same }), false, JSON.stringify(same));
  for (const more of [{ folderId: "fld_a" }, { access: "public" }, { source: {} }, { port: 80 }, { autoDeploy: true }, { settings: {} }, { somethingNew: 1 }]) assert.equal(putsLive("sites.update", { siteId: "sit_a", ...more }), true);
});

test("only people named in the field the action uses count alone", () => {
  const land = { places: [], people: ["usr_a"] };
  const who = (cap: string, i: object) => letIn(cap, i, land, none)?.people ?? null;
  assert.deepEqual(who("files.share", { fileId: "fil_a", subject: { kind: "person", id: "usr_a" }, level: "view" }), ["usr_a"]);
  assert.deepEqual(who("channels.members.add", { channelId: "chn_a", personIds: ["usr_a", "usr_b"] }), ["usr_a", "usr_b"]);
  assert.deepEqual(who("projects.members.set", { projectId: "prj_a", principal: "usr_a", role: "member" }), ["usr_a"]);
  for (const [cap, i] of [
    ["files.share", { fileId: "fil_a", subject: { kind: "person", id: "usr_a" }, personId: "usr_b" }],
    ["files.share", { fileId: "fil_a", subject: { kind: "person", id: "usr_a", email: "x@y.z" } }],
    ["files.share", { fileId: "fil_a", subject: { kind: "group", id: "grp_a" } }],
    ["files.share", { fileId: "fil_a", subject: { kind: "agent", id: "usr_a" } }],
    ["projects.members.set", { projectId: "prj_a", principal: "rol_member" }],
    ["channels.members.add", { channelId: "chn_a", personIds: ["usr_a", "agt_a"] }],
    ["channels.members.add", { channelId: "chn_a", personIds: [] }],
    ["access.groups.add_member", { groupId: "grp_a", principal: "usr_a" }],
    ["access.policies.set", { personId: "usr_a" }],
  ] as const) assert.equal(who(cap, i), null, `${cap} ${JSON.stringify(i)}`);
});

test("a move counts who opens the folder it goes to, and only when that folder is known", () => {
  const land = { places: [{ type: "file", id: "fil_a" }, { type: "folder", id: "fld_b" }], people: [] };
  assert.equal(letIn("files.move", { fileId: "fil_a", toFolderId: "fld_b" }, land, none), land);
  assert.equal(letIn("files.move", { fileId: "fil_a", toFolderId: "fld_c" }, land, none), null);
  assert.equal(letIn("files.move", { fileId: "fil_a", toFolderId: "fld_b" }, { ...land, partial: true }, none), null);
  const folders = { places: [{ type: "folder", id: "fld_a" }, { type: "folder", id: "fld_b" }], people: [] };
  assert.equal(letIn("folders.move", { folderId: "fld_a", parentId: "fld_b" }, folders, none), folders);
  assert.equal(letIn("folders.move", { folderId: "fld_a", parentId: null }, folders, none), null, "to the top");
  assert.equal(letIn("files.folder.move", { folderId: "fld_a", toParentId: "fld_b" }, folders, none), folders);
  assert.equal(letIn("folders.place", { folderId: "fld_b", resource: { type: "file", id: "fil_a" } }, land, none), land);
});

test("a site counts who can open that site, now and after the change", () => {
  const at = (access: string) => (): string => access;
  const to = (cap: string, i: object, access: string) => letIn(cap, { siteId: "sit_a", ...i }, null, at(access));
  assert.equal(to("sites.deploy", {}, "private")?.exactly, true);
  assert.equal(to("sites.deploy", {}, "space")?.exactly, undefined);
  assert.equal(to("sites.deploy", {}, "space")?.places.length, 1);
  for (const open of ["public", "password"]) assert.equal(to("sites.deploy", {}, open), null, open);
  assert.equal(to("sites.update", { access: "public" }, "private"), null);
  assert.equal(to("sites.update", { access: "private" }, "public"), null, "it was open until now");
  assert.equal(to("sites.promote", {}, "private"), null);
  assert.equal(to("sites.ship", { name: "Other" }, "private"), null);
  assert.equal(letIn("sites.ship", { name: "Shop" }, null, at("private")), null);
});

test("putting a site live counts as open to others unless it is known that nobody else can open it", () => {
  const live = (cap: string, i: object, others: boolean) => liveForOthers(cap, { siteId: "sit_a", ...i }, () => others);
  for (const cap of ["sites.deploy", "sites.ship", "sites.build", "sites.publish", "sites.rollback", "sites.preview_promote"]) {
    assert.equal(live(cap, {}, true), true, cap);
    assert.equal(live(cap, {}, false), false, `${cap}, only its person`);
  }
  assert.equal(live("sites.promote", {}, false), true, "the public internet");
  assert.equal(live("sites.ship", { name: "Other" }, false), true, "a site found by name");
  assert.equal(liveForOthers("sites.ship", { name: "Shop" }, () => false), true, "a new site");
  for (const access of ["space", "password", "public"]) assert.equal(live("sites.update", { access }, false), true, access);
  assert.equal(live("sites.update", { access: "private" }, true), false, "closing it");
  assert.equal(live("files.create", {}, true), false);
  // the card offers "Always allow" only for a question under "approve"
  for (const cap of PUTS_LIVE) assert.notEqual(liveAct(cap), "approve");
});

test("only a real change of who may open a site counts as one", () => {
  const to = (cap: string, i: object, now?: string) => changesWhoOpens(cap, { siteId: "sit_a", ...i }, () => now);
  for (const access of ["space", "password", "public"]) assert.equal(to("sites.update", { access }, "private"), true, access);
  assert.equal(to("sites.update", { access: "private" }, "public"), true, "closing it too");
  assert.equal(to("sites.update", { access: "public", folderId: "fld_a" }, "space"), true, "with something else beside it");
  assert.equal(to("sites.update", { access: "space", folderId: "fld_a" }, "space"), false, "the same as today");
  assert.equal(to("sites.update", { folderId: "fld_a" }, "space"), false, "not named");
  assert.equal(to("sites.update", { access: "public" }), false, "a site that is not there");
  for (const cap of PUTS_LIVE) if (cap !== "sites.update") assert.equal(to(cap, { access: "public" }, "private"), false, cap);
});
