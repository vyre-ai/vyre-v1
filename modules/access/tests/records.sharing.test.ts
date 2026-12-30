// Records sharing (DESIGN-records-sharing): who a type or a record is open to, the export right a grant can carry, and a record that differs from its type.
import test from "node:test";
import assert from "node:assert/strict";
import { authorize } from "../../../kernel/src/authorize/index.ts";
import { putPrincipal } from "../handlers/roles.ts";
import { audienceSet, folderNarrow, recordMarks, share, sharesOf, unshare } from "../handlers/share.ts";
import type { ShareCtx } from "../handlers/share.ts";
import { personalMatrix } from "../../../host/src/invoke.ts";
import { MemoryDb } from "../fixtures/db.ts";
import { EVERYONE, storeOf } from "../projections.ts";

const NOW = 1_700_000_000_000;

function rig() {
  const db = new MemoryDb();
  const events: { name: string; payload: unknown }[] = [];
  const ctx: ShareCtx = {
    space: "spc_test",
    principal: { kind: "person", id: "usr_ada" },
    trace: { traceId: "0123456789abcdef0123456789abcdef" },
    now: () => NOW,
    db,
    emit(name, _subject, payload) {
      events.push({ name, payload });
    },
  };
  const store = storeOf(ctx);
  const everyone = store.groups.get(EVERYONE)!;
  for (const id of ["usr_ada", "usr_bea", "usr_cal", "usr_dee"]) {
    putPrincipal(store, { id, kind: "person", name: id });
    store.setRoles(id, [id === "usr_ada" ? "rol_owner" : "rol_member"]);
    everyone.members.push({ kind: "person", id });
  }
  store.resources.set("spc_test", {
    id: "spc_test",
    type: "space",
    parentId: null,
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
  });
  store.resources.set("deal", {
    id: "deal",
    type: "record_type",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
  });
  for (const id of ["rec_one", "rec_two"])
    store.resources.set(id, { id, type: "record", parentId: "deal", label: "public", ownerId: "usr_ada", holds: 0 });
  // what the host adds to every snapshot: the roles' standard level on the Space
  store.grants.set("gnt_owner", {
    id: "gnt_owner",
    subject: { kind: "role", id: "rol_owner" },
    resource: { type: "space", id: "spc_test" },
    level: "manage",
    conditions: {},
    by: "svc_host",
    createdAt: 1,
  });
  store.grants.set("gnt_member", {
    id: "gnt_member",
    subject: { kind: "role", id: "rol_member" },
    resource: { type: "space", id: "spc_test" },
    level: "edit",
    conditions: {},
    by: "svc_host",
    createdAt: 1,
  });
  store.bump();
  const as = (id: string): ShareCtx => ({ ...ctx, principal: { kind: "person", id } });
  const can = (
    who: string,
    resource: { type: string; id: string },
    level: "view" | "edit" | "manage" = "view",
    perm: string | null = null,
  ): boolean =>
    authorize(store.snapshot(), { principal: who, action: { perm, level }, resource, now: NOW }).effect === "allow";
  return { ctx, store, as, can, events };
}
const deal = { type: "record_type", id: "deal" };
const one = { type: "record", id: "rec_one" };
const person = (id: string) => ({ kind: "person" as const, id });
async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { error?: { code?: string } }).error?.code ?? "no code";
  }
  return "no error";
}

test("Only people added cuts a type off from the Space: the others lose it, admins and the people added keep it", async () => {
  const r = rig();
  assert.ok(r.can("usr_dee", deal) && r.can("usr_dee", one), "a member sees it through the Space");
  assert.deepEqual(await audienceSet(r.ctx, { resource: deal, audience: "added" }), {
    audience: "added",
    exporters: "admins",
    outside: false,
  });
  assert.ok(!r.can("usr_dee", deal) && !r.can("usr_dee", one), "Dee was not added");
  assert.ok(r.can("usr_ada", deal) && r.can("usr_ada", one, "manage"));
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "edit" });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view" });
  assert.ok(r.can("usr_bea", one, "edit"), "Bea edits a deal");
  assert.ok(r.can("usr_cal", one) && !r.can("usr_cal", one, "edit"), "Cal reads it and cannot edit");
  assert.ok(!r.can("usr_dee", one));
  const of = await sharesOf(r.ctx, { resource: deal });
  assert.equal(of.audience, "added");
  assert.deepEqual(
    of.shares
      .filter((x) => x.through === "direct" && x.grant.source === undefined)
      .map((x) => [x.grant.subject.id, x.grant.level])
      .sort(),
    [
      ["usr_bea", "edit"],
      ["usr_cal", "view"],
    ],
  );
  await audienceSet(r.ctx, { resource: deal, audience: "space" });
  assert.ok(r.can("usr_dee", one), "back to everyone: the Space reaches it again");
  assert.ok(
    !(await sharesOf(r.ctx, { resource: deal })).shares.some((x) => x.grant.source === "audience"),
    "the keepers' grants went with the choice",
  );
});

test("export is a right a grant carries, and only from someone who holds it", async () => {
  const r = rig();
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view" });
  assert.ok(!r.can("usr_cal", deal, "view", "records.export"), "a member has no export by role");
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view", export: true });
  assert.ok(
    r.can("usr_cal", deal, "view", "records.export") && r.can("usr_cal", one, "view", "records.export"),
    "Cal can export what he can see",
  );
  assert.ok(!r.can("usr_cal", deal, "edit"), "export is not edit");
  // changing the level keeps the flag
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "edit" });
  assert.ok(r.can("usr_cal", deal, "edit", "records.export"));
  // Bea may not hand it on: she cannot export, and a member cannot share a type without the right
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "manage" });
  assert.equal(
    await code(share(r.as("usr_bea"), { resource: deal, subject: person("usr_dee"), level: "view", export: true })),
    "permission.not_contained",
  );
  await share(r.as("usr_bea"), { resource: deal, subject: person("usr_dee"), level: "view" });
  // the flag is for records only
  r.store.resources.set("sit_x", {
    id: "sit_x",
    type: "site",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
  });
  assert.equal(
    await code(
      share(r.ctx, {
        resource: { type: "site", id: "sit_x" },
        subject: person("usr_bea"),
        level: "view",
        export: true,
      }),
    ),
    "validation.bad_input",
  );
  // taking the flag away
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view", export: false });
  assert.ok(!r.can("usr_cal", deal, "view", "records.export"));
});

test("Anyone who can view may export when the type says so; Admins only takes it and the chosen flags back", async () => {
  const r = rig();
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view" });
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "view", export: true });
  assert.equal((await sharesOf(r.ctx, { resource: deal })).exporters, "chosen");
  assert.deepEqual(await audienceSet(r.ctx, { resource: deal, exporters: "viewers" }), {
    audience: "added",
    exporters: "viewers",
    outside: false,
  });
  assert.ok(r.can("usr_cal", deal, "view", "records.export"), "Cal can view, so he exports");
  assert.ok(!r.can("usr_dee", deal, "view", "records.export"), "Dee cannot view, so she does not");
  await audienceSet(r.ctx, { resource: deal, exporters: "admins" });
  assert.ok(!r.can("usr_cal", deal, "view", "records.export") && !r.can("usr_bea", deal, "view", "records.export"));
  assert.equal((await sharesOf(r.ctx, { resource: deal })).exporters, "admins");
  // Chosen people holds as a choice before anyone is chosen, and a flag given later keeps it there
  assert.equal((await audienceSet(r.ctx, { resource: deal, exporters: "chosen" })).exporters, "chosen");
  assert.equal((await sharesOf(r.ctx, { resource: deal })).exporters, "chosen");
  assert.ok(!r.can("usr_cal", deal, "view", "records.export"), "nobody chosen yet");
  assert.equal(
    await code(audienceSet(r.as("usr_cal"), { resource: deal, exporters: "viewers" })),
    "permission.no_grant",
  );
});

test("one record can be cut off from its type and put back", async () => {
  const r = rig();
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "edit" });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view" });
  const before = await sharesOf(r.ctx, { resource: one });
  assert.equal(before.inherits, "deal");
  await audienceSet(r.ctx, { resource: one, audience: "me" });
  assert.ok(!r.can("usr_bea", one) && !r.can("usr_cal", one), "Bea and Cal lose the one deal at once");
  assert.ok(r.can("usr_bea", { type: "record", id: "rec_two" }, "edit"), "the others stay");
  assert.ok(r.can("usr_ada", one, "manage"));
  assert.equal((await sharesOf(r.ctx, { resource: one })).audience, "me");
  assert.equal((await sharesOf(r.ctx, { resource: one })).inherits, undefined);
  // the record can still be shared on its own
  await share(r.ctx, { resource: one, subject: person("usr_cal"), level: "view" });
  assert.ok(r.can("usr_cal", one));
  await audienceSet(r.ctx, { resource: one, audience: "space" });
  assert.ok(r.can("usr_bea", one, "edit"), "back to following the type");
  assert.equal((await sharesOf(r.ctx, { resource: one })).inherits, "deal");
});

test("an admin who sets a record to Only me keeps it even when someone else made it", async () => {
  const r = rig();
  r.store.resources.get("rec_two")!.ownerId = "usr_bea";
  r.store.bump();
  await audienceSet(r.ctx, { resource: { type: "record", id: "rec_two" }, audience: "me" });
  assert.ok(r.can("usr_ada", { type: "record", id: "rec_two" }, "manage"));
  assert.ok(r.can("usr_bea", { type: "record", id: "rec_two" }, "manage"), "its owner keeps it");
  assert.ok(!r.can("usr_cal", { type: "record", id: "rec_two" }));
});

test("sharing a record type needs Manage or the right to share it on", async () => {
  const r = rig();
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "edit" });
  assert.equal(
    await code(share(r.as("usr_bea"), { resource: deal, subject: person("usr_cal"), level: "view" })),
    "permission.no_grant",
  );
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "edit", reshare: true });
  await share(r.as("usr_bea"), { resource: deal, subject: person("usr_cal"), level: "view" });
  assert.ok(r.can("usr_cal", deal));
  assert.equal(
    await code(share(r.as("usr_bea"), { resource: deal, subject: person("usr_dee"), level: "manage" })),
    "permission.not_contained",
  );
  const gone = await unshare(r.ctx, { resource: deal, subject: person("usr_cal") });
  assert.equal(gone.revoked, 1);
});

test("record marks name the rows that differ and whether the caller was given the type by name", async () => {
  const r = rig();
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view" });
  await audienceSet(r.ctx, { resource: one, audience: "me" });
  await share(r.ctx, { resource: { type: "record", id: "rec_two" }, subject: person("usr_bea"), level: "edit" });
  const ada = await recordMarks(r.ctx, { type: "deal" });
  assert.deepEqual(
    ada.rows.map((x) => [x.id, x.audience, x.direct]),
    [
      ["rec_one", "me", 0],
      ["rec_two", "space", 1],
    ],
  );
  assert.equal(ada.typeShared, false, "she owns it");
  const cal = await recordMarks(r.as("usr_cal"), { type: "deal" });
  assert.equal(cal.typeShared, true);
  assert.equal(cal.audience, "added");
});

test("the caller's rights come back with the shares, so the app draws Share and Export only for those who can", async () => {
  const r = rig();
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view" });
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "edit", reshare: true, export: true });
  assert.deepEqual((await sharesOf(r.ctx, { resource: deal })).can, {
    manage: true,
    edit: true,
    share: true,
    export: true,
  });
  assert.deepEqual((await sharesOf(r.as("usr_cal"), { resource: deal })).can, {
    manage: false,
    edit: false,
    share: false,
    export: false,
  });
  assert.deepEqual((await sharesOf(r.as("usr_bea"), { resource: one })).can, {
    manage: false,
    edit: true,
    share: true,
    export: true,
  });
  assert.deepEqual((await recordMarks(r.as("usr_cal"), { type: "deal" })).can, {
    manage: false,
    edit: false,
    share: false,
    export: false,
  });
  // Dee was not added: she is told nothing about the type (no rights, not shared with her, no rows, and not the type's own audience), and the call is not refused
  assert.deepEqual(await recordMarks(r.as("usr_dee"), { type: "deal" }), {
    can: { manage: false, edit: false, share: false, export: false },
    typeShared: false,
    audience: "added",
    rows: [],
  });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view", export: true });
  assert.equal((await recordMarks(r.as("usr_cal"), { type: "deal" })).can.export, true);
});

test("an agent acts with the asker's access, never more: Dee's agent cannot read Deals, Bea's can", async () => {
  const r = rig();
  putPrincipal(r.store, { id: "agt_helper", kind: "agent", name: "Helper", owner: "usr_dee" });
  r.store.setRoles("agt_helper", ["rol_member"]);
  r.store.bump();
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_bea"), level: "edit" });
  await share(r.ctx, { resource: deal, subject: { kind: "agent", id: "agt_helper" }, level: "edit" }); // an agent can be added to the sheet like a person
  const asks = (asker: string, resource: { type: string; id: string }): boolean =>
    authorize(r.store.snapshot(), {
      principal: "agt_helper",
      actingFor: asker,
      action: { perm: null, level: "view" },
      resource,
      now: NOW,
    }).effect === "allow";
  assert.ok(
    !asks("usr_dee", deal) && !asks("usr_dee", one),
    "Dee was not added, so the agent added to the sheet still reads nothing for her",
  );
  assert.ok(asks("usr_bea", deal) && asks("usr_bea", one), "Bea was");
  assert.ok(
    !authorize(r.store.snapshot(), {
      principal: "agt_helper",
      actingFor: "usr_bea",
      action: { perm: "records.export", level: "view" },
      resource: deal,
      now: NOW,
    }).effect.startsWith("allow"),
    "and her agent has no export either",
  );
});

test("links outside the Space are off for a type until its sheet turns them on", async () => {
  const r = rig();
  assert.equal((await sharesOf(r.ctx, { resource: deal })).outside, false);
  assert.equal((await audienceSet(r.ctx, { resource: deal, outside: true })).outside, true);
  assert.equal((await sharesOf(r.ctx, { resource: deal })).outside, true);
  assert.equal((await audienceSet(r.ctx, { resource: deal, outside: false })).outside, false);
  assert.equal(
    await code(audienceSet(r.ctx, { resource: one, outside: true })),
    "validation.bad_input",
    "a type setting, not a record's",
  );
});

test("a record's Files folder follows its record: who cannot see the record cannot open the folder, and it goes with the record when it is set apart", async () => {
  const r = rig();
  r.store.resources.set("fld_deal", {
    id: "fld_deal",
    type: "folder",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
    row: { name: "Acme files", itemType: "file", scope: "space" },
  });
  r.store.bump();
  const folder = { type: "folder", id: "fld_deal" };
  assert.ok(r.can("usr_dee", folder), "a Space folder is open to the Space until it follows a record");
  await audienceSet(r.ctx, { resource: folder, follows: "rec_one" });
  assert.ok(r.can("usr_dee", folder), "it follows rec_one, which follows the Space");
  await audienceSet(r.ctx, { resource: deal, audience: "added" });
  await share(r.ctx, { resource: deal, subject: person("usr_cal"), level: "view" });
  assert.ok(!r.can("usr_dee", folder) && r.can("usr_cal", folder), "Dee was not added, Cal was");
  await audienceSet(r.ctx, { resource: one, audience: "me" });
  assert.ok(!r.can("usr_cal", folder) && r.can("usr_ada", folder), "the record is Only me, so is its folder");
  assert.equal(await code(audienceSet(r.ctx, { resource: one, follows: "rec_two" })), "validation.bad_input");
});

test("hanging a folder under a record needs Manage on the folder from any caller but the host's own services: a form, a site or an Automation's service is refused", async () => {
  const r = rig();
  r.store.resources.set("fld_deal", {
    id: "fld_deal",
    type: "folder",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
    row: { name: "Acme files", itemType: "file", scope: "space" },
  });
  r.store.bump();
  const folder = { type: "folder", id: "fld_deal" };
  const asService = (id: string): ShareCtx => ({ ...r.ctx, principal: { kind: "service", id } });
  for (const id of ["svc_form_x", "svc_site_x", `svc_${"a1".repeat(16)}`, "svc_unknown"])
    assert.equal(
      await code(audienceSet(asService(id), { resource: folder, follows: "rec_one" })),
      "permission.no_grant",
      `${id} is refused`,
    );
  await audienceSet(asService("svc_host"), { resource: folder, follows: "rec_one" });
});

test("a folder that could not follow its record: the refused caller cannot narrow it either, the host's own service can, and then it is no wider than the people added", async () => {
  const r = rig();
  r.store.resources.set("fld_deal", {
    id: "fld_deal",
    type: "folder",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
    row: { name: "Acme files", itemType: "file", scope: "space" },
  });
  r.store.bump();
  const folder = { type: "folder", id: "fld_deal" };
  const tenant: ShareCtx = { ...r.ctx, principal: { kind: "service", id: "svc_form_x" } };
  assert.equal(await code(audienceSet(tenant, { resource: folder, follows: "rec_one" })), "permission.no_grant");
  assert.equal(
    await code(audienceSet(tenant, { resource: folder, audience: "added" })),
    "permission.no_grant",
    "the refused caller has no Manage to narrow with",
  );
  assert.ok(r.can("usr_dee", folder), "so it stays open to the Space until the host steps in");
  assert.equal(
    await code(folderNarrow(tenant, { folderId: "fld_deal" })),
    "permission.no_grant",
    "only the host's own service has the safety step",
  );
  await folderNarrow({ ...r.ctx, principal: { kind: "service", id: "svc_host" } }, { folderId: "fld_deal" });
  assert.ok(!r.can("usr_dee", folder), "the host's narrowing closes it to a member who was not added");
  assert.ok(r.can("usr_ada", folder), "the owner still opens it");
  assert.equal(
    await code(
      audienceSet(
        { ...r.ctx, principal: { kind: "service", id: "svc_form_x" } },
        { resource: folder, audience: "space" },
      ),
    ),
    "validation.not_found",
    "and a tenant's service cannot widen it again: it cannot even see it now",
  );
});

test("an agent changes who a type is open to on behalf of an admin, and is refused on behalf of a member without manage; with no one behind it it is refused", async () => {
  const r = rig();
  putPrincipal(r.store, { id: "agt_helper", kind: "agent", name: "Helper", owner: "usr_ada" });
  r.store.setRoles("agt_helper", ["rol_member"]);
  r.store.grants.set("gnt_agent_manage", {
    id: "gnt_agent_manage",
    subject: { kind: "agent", id: "agt_helper" },
    resource: { type: "record_type", id: "deal" },
    level: "manage",
    conditions: {},
    by: "usr_ada",
    createdAt: 1,
  });
  r.store.bump();
  // the host's ctx carries the person an agent acts for as a plain id string
  const agentFor = (asker?: string): ShareCtx => ({
    ...r.ctx,
    principal: { kind: "agent", id: "agt_helper" },
    ...(asker ? { actingFor: asker as never } : {}),
  });
  assert.equal(
    await code(audienceSet(agentFor(), { resource: deal, audience: "added" })),
    "permission.no_grant",
    "an agent with no one behind it acts for no one",
  );
  assert.equal(
    await code(audienceSet(agentFor("usr_dee"), { resource: deal, audience: "added" })),
    "permission.no_grant",
    "acting for a member without manage: refused, whatever the agent's own grant",
  );
  assert.equal(
    (await audienceSet(agentFor("usr_ada"), { resource: deal, audience: "added" })).audience,
    "added",
    "acting for the owner: allowed",
  );
  // the narrowing holds the other way round: an agent without its own grant gets nothing from an admin asker beyond what the grants allow together
  r.store.grants.delete("gnt_agent_manage");
  r.store.bump();
  assert.ok(!r.can("agt_helper", deal, "manage"), "the agent holds no manage of its own now");
});

test("a caller with little right that triggers the refusal does not close the folder: the host attaches it to its record itself and it then follows the record", async () => {
  const r = rig();
  r.store.resources.set("fld_deal", {
    id: "fld_deal",
    type: "folder",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
    row: { name: "Acme files", itemType: "file", scope: "space" },
  });
  r.store.bump();
  const folder = { type: "folder", id: "fld_deal" };
  const tenant: ShareCtx = { ...r.ctx, principal: { kind: "service", id: "svc_form_x" } };
  assert.equal(await code(audienceSet(tenant, { resource: folder, follows: "rec_one" })), "permission.no_grant");
  await audienceSet(
    { ...r.ctx, principal: { kind: "service", id: "svc_host" } },
    { resource: folder, follows: "rec_one" },
  );
  assert.ok(r.can("usr_dee", folder), "it follows rec_one, which follows the Space: nobody is shut out");
  assert.equal(r.store.resources.get("fld_deal")!.parentId, "rec_one");
});

const folderRig = (names: string[]) => {
  const r = rig();
  for (const id of names)
    r.store.resources.set(id, {
      id,
      type: "folder",
      parentId: "spc_test",
      label: "public",
      ownerId: "usr_ada",
      holds: 0,
      row: { name: id, itemType: "file", scope: "space" },
    });
  r.store.bump();
  const press: ShareCtx = { ...r.ctx, origin: "user", depth: 0 }; // Ada pressing it herself in the app
  const host: ShareCtx = { ...r.ctx, principal: { kind: "service", id: "svc_host" } };
  const chosen = (id: string): boolean => r.store.resources.get(id)!.row?.["audienceChosen"] === true;
  return { r, press, host, chosen, f: (id: string) => ({ type: "folder", id }) };
};

test("a folder whose audience a person chose is not re-attached by the host: a manager's narrowing is never undone; a folder nobody chose still follows", async () => {
  const { r, press, host, chosen, f } = folderRig(["fld_chosen", "fld_plain"]);
  await audienceSet(press, { resource: f("fld_chosen"), audience: "added" });
  assert.ok(chosen("fld_chosen"));
  assert.ok(!r.can("usr_dee", f("fld_chosen")), "closed by the manager's choice");
  await audienceSet(host, { resource: f("fld_chosen"), follows: "rec_one" });
  assert.ok(!r.can("usr_dee", f("fld_chosen")), "the host's re-attach left it closed");
  assert.equal(r.store.resources.get("fld_chosen")!.parentId, "spc_test", "and did not move it");
  await audienceSet(host, { resource: f("fld_plain"), follows: "rec_one" });
  assert.equal(r.store.resources.get("fld_plain")!.parentId, "rec_one", "a folder nobody chose follows its record");
  await folderNarrow(host, { folderId: "fld_plain" });
  assert.ok(!chosen("fld_plain"), "the host's own narrowing is not a person's choice");
});

test("only a person's own press is a choice: an agent working under a person's Manage, a call another capability makes for them and a tenant service do not switch off the host's self-heal", async () => {
  const { r, host, chosen, f } = folderRig(["fld_a", "fld_b", "fld_c"]);
  putPrincipal(r.store, { id: "agt_helper", kind: "agent", name: "Helper", owner: "usr_ada" });
  r.store.setRoles("agt_helper", ["rol_member"]);
  r.store.grants.set("gnt_agent_folder", {
    id: "gnt_agent_folder",
    subject: { kind: "agent", id: "agt_helper" },
    resource: { type: "folder", id: "fld_a" },
    level: "manage",
    conditions: {},
    by: "usr_ada",
    createdAt: 1,
  });
  r.store.bump();
  // an agent acting for Ada opens the folder to the Space and narrows it again: neither is a choice
  const agent: ShareCtx = {
    ...r.ctx,
    principal: { kind: "agent", id: "agt_helper" },
    actingFor: "usr_ada",
    origin: "user",
  };
  await audienceSet(agent, { resource: f("fld_a"), audience: "added" });
  assert.ok(!chosen("fld_a"), "an agent's change records no choice");
  // Ada's person principal, but through another capability (chat's own home folder code) or an MCP door: not her press
  for (const origin of ["engine", "mcp", "hook"])
    await audienceSet({ ...r.ctx, origin }, { resource: f("fld_b"), audience: "added" });
  await audienceSet({ ...r.ctx, origin: "user", depth: 1 }, { resource: f("fld_b"), audience: "added" });
  // a context that does not say its depth is not taken for a press either (fails closed)
  await audienceSet({ ...r.ctx, origin: "user" }, { resource: f("fld_b"), audience: "added" });
  assert.ok(
    !chosen("fld_b"),
    "a call made on her behalf, or by another capability (chat's own folder code), is not her press",
  );
  // so the host still re-attaches a folder an agent opened
  await audienceSet(host, { resource: f("fld_a"), follows: "rec_one" });
  assert.equal(r.store.resources.get("fld_a")!.parentId, "rec_one");
  // a tenant service has no Manage at all, so it cannot even try
  const tenant: ShareCtx = { ...r.ctx, principal: { kind: "service", id: "svc_form_x" } };
  assert.equal(await code(audienceSet(tenant, { resource: f("fld_c"), audience: "space" })), "permission.no_grant");
  assert.ok(!chosen("fld_c"));
});

test("a person's no-op re-ask and an explicit \"space\" both count as a choice; a manager's follow clears it", async () => {
  const { r, press, host, chosen, f } = folderRig(["fld_x", "fld_y"]);
  // asking for what it already is (open to the Space) still records the choice
  const out = await audienceSet(press, { resource: f("fld_x"), audience: "space" });
  assert.equal(out.audience, "space");
  assert.ok(chosen("fld_x"), "a no-op re-ask is a choice");
  await audienceSet(host, { resource: f("fld_x"), follows: "rec_one" });
  assert.equal(r.store.resources.get("fld_x")!.parentId, "spc_test", "an explicit space is kept by design");
  // a manager who makes it follow has chosen to follow: the flag goes, and the host may re-attach it again
  await audienceSet(press, { resource: f("fld_x"), follows: "rec_one" });
  assert.equal(r.store.resources.get("fld_x")!.parentId, "rec_one");
  assert.ok(!chosen("fld_x"), "following clears the choice");
});

test("what a folder follows is read from access.shares_of (inherits), not from the Files tree: empty before the follow, the record after it, and gone again when the folder is moved", async () => {
  const r = rig();
  r.store.resources.set("fld_deal", {
    id: "fld_deal",
    type: "folder",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
    row: { name: "Acme files", itemType: "file", scope: "space" },
  });
  r.store.bump();
  const folder = { type: "folder", id: "fld_deal" };
  const host: ShareCtx = { ...r.ctx, principal: { kind: "service", id: "svc_host" } };
  assert.equal((await sharesOf(r.ctx, { resource: folder })).inherits, undefined, "it follows nothing yet");
  await audienceSet(host, { resource: folder, follows: "rec_one" });
  assert.equal(
    (await sharesOf(r.ctx, { resource: folder })).inherits,
    "rec_one",
    "after the real follow it says which record",
  );
});

test("inherits on a folder shows the record only to a caller who may view that record: a viewer of the folder alone gets it omitted", async () => {
  const r = rig();
  r.store.resources.set("fld_deal", {
    id: "fld_deal",
    type: "folder",
    parentId: "spc_test",
    label: "public",
    ownerId: "usr_ada",
    holds: 0,
    row: { name: "Acme files", itemType: "file", scope: "space" },
  });
  r.store.bump();
  const folder = { type: "folder", id: "fld_deal" };
  const host: ShareCtx = { ...r.ctx, principal: { kind: "service", id: "svc_host" } };
  await audienceSet(host, { resource: folder, follows: "rec_one" });
  // while the record is open to the Space, anyone who may see the folder is told which record it follows
  assert.equal((await sharesOf(r.as("usr_dee"), { resource: folder })).inherits, "rec_one");
  // the record is made private to its people: Dee is given the folder by name and may view it, but not the record
  await audienceSet(r.ctx, { resource: one, audience: "added" });
  await share(r.ctx, { resource: folder, subject: person("usr_dee"), level: "view" });
  assert.ok(r.can("usr_dee", folder), "Dee may view the folder");
  assert.ok(!r.can("usr_dee", one), "but not the record");
  assert.equal(
    (await sharesOf(r.as("usr_dee"), { resource: folder })).inherits,
    undefined,
    "so the record is not named to her",
  );
  assert.equal((await sharesOf(r.ctx, { resource: folder })).inherits, "rec_one", "Ada sees it");
});

/** A person's press in a Personal Space: the door first, wired to what this store says is "Only me", then the handler. */
const personalPress = (r: ReturnType<typeof rig>, press: ShareCtx) => async (input: Parameters<typeof audienceSet>[1]): Promise<void> => {
  const door = personalMatrix({ kind: () => "personal", caps: [{ name: "access.audience_set", teamOnly: true }], onlyMe: (id) => r.store.resources.get(id)?.row?.["audience"] === "me" });
  door.gate("access.audience_set", "t", { principal: { kind: "person", id: "usr_ada" }, input } as never);
  await audienceSet(press, input);
};
test("a Personal Space folder inside a closed folder is not opened by tying it to an open record", async () => {
  const { r, press, f } = folderRig(["fld_top", "fld_in"]);
  r.store.resources.get("fld_in")!.parentId = "fld_top";
  r.store.bump();
  await audienceSet(press, { resource: f("fld_top"), audience: "added" });
  assert.equal(r.can("usr_dee", f("fld_in")), false, "SETUP");
  await assert.rejects(personalPress(r, press)({ resource: f("fld_in"), follows: "rec_one" }));
  assert.equal(r.can("usr_dee", f("fld_in")), false);
});
test("a Personal Space folder of an Only me record is not opened by tying it to an open one", async () => {
  const { r, press, f } = folderRig(["fld_rec"]);
  await personalPress(r, press)({ resource: one, audience: "me" });
  await personalPress(r, press)({ resource: f("fld_rec"), follows: "rec_one" });
  assert.equal(r.can("usr_dee", f("fld_rec")), false, "SETUP");
  await assert.rejects(personalPress(r, press)({ resource: f("fld_rec"), follows: "rec_two" }));
  assert.equal(r.can("usr_dee", f("fld_rec")), false);
});
