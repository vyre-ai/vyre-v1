// A Space Admin who holds no grant on a project sees who it is open to and limits it (access.shares_of and access.audience_set on the project\x27s record), and can open it again. Run on a
// server-role daemon with the real access module. Nobody else gains this: not a Developer or a Member, not through Only me, and not a copy of the Admin role, which would shut itself out.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let admin: Person, head: Person, dev: Person, mia: Person, sana: Person;
let n = 0;

before(async () => {
  h = await bootHour();
});
after(async () => {
  await h?.stop();
});

const key = () => ({ idempotencyKey: `lim-${++n}` });

async function project(title: string): Promise<{ id: string; resource: { type: "record"; id: string } }> {
  const id = (await mia.call("projects.create", { type: "project", title, ...key() })).projectId as string;
  const got = (await mia.call("projects.get", { projectId: id })).project as { recordId: string };
  return { id, resource: { type: "record", id: got.recordId } };
}
/** What the server would let this person do on the project itself, or "none". */
async function reach(who: Person, projectId: string): Promise<string> {
  const got = await who.call("access.reach", { items: [{ type: "project", id: projectId }] });
  return (got.items as { level: string }[])[0]!.level;
}

test("an owner, an admin, a copy of the admin role, a developer and two members join", async () => {
  const copy = (await h.owner.call("access.roles.create", { name: "Head", cloneFrom: "rol_admin", ...key() })).role as { id: string };
  const roles = (await h.owner.call("access.roles.list")).roles as { id: string; name: string }[];
  const add = async (label: string, roleId: string) => {
    const email = `${label}@firm.test`;
    const p = h.person(label, label, email, `${label} horse battery staple 9`);
    const inv = await h.owner.call("members.invites.create", { role: roleId, email });
    await join(h, p, decodeURIComponent(new URL(String(inv.link)).pathname.split("/").pop()!), { device: "web" });
    return p;
  };
  const named = (name: string) => roles.find((r) => r.name === name)!.id;
  admin = await add("ada", named("Admin"));
  head = await add("hana", copy.id);
  dev = await add("dana", named("Developer"));
  mia = await add("mia", named("Member"));
  sana = await add("sana", named("Member"));
});

test("an admin who holds no grant sees who it is open to, limits it and opens it again", async () => {
  const p = await project("Payroll rework");
  const before = await admin.call("access.shares_of", { resource: p.resource });
  assert.equal(before["audience"], "space");
  assert.equal((before["can"] as { manage: boolean }).manage, true, "the screen is told the admin may change it");
  assert.equal((await admin.call("access.audience_set", { resource: p.resource, audience: "added" }))["audience"], "added");
  assert.equal(await reach(sana, p.id), "none", "a member who is not on it lost the project");
  assert.notEqual(await reach(admin, p.id), "none", "the admin still holds it");
  assert.equal((await admin.call("access.audience_set", { resource: p.resource, audience: "space" }))["audience"], "space");
  assert.notEqual(await reach(sana, p.id), "none", "open again");
});

test("a developer and a member can neither read the list nor change it", async () => {
  const p = await project("Office move");
  for (const who of [dev, sana]) {
    await who.refused("access.shares_of", { resource: p.resource }, /^permission\./, `${who.label} reads who it is open to`);
    await who.refused("access.audience_set", { resource: p.resource, audience: "added" }, /^permission\./, `${who.label} limits it`);
  }
  assert.notEqual(await reach(sana, p.id), "none", "nothing changed");
});

test("it is for projects: an admin still cannot limit another record they hold no grant on", async () => {
  const id = ((await mia.call("records.create", { type: "contact", fields: { name: "Private supplier" }, ...key() })).record as { id: string }).id;
  const resource = { type: "record", id };
  await admin.refused("access.audience_set", { resource, audience: "added" }, /^permission\./, "an admin limits somebody\x27s contact");
});

test("an admin cannot take a project for only themselves, and does not find one that is only its maker\x27s", async () => {
  const p = await project("Hiring plan");
  await admin.refused("access.audience_set", { resource: p.resource, audience: "me" }, /^permission\./, "an admin makes it only theirs");
  assert.notEqual(await reach(sana, p.id), "none", "nothing changed");
  await mia.call("access.audience_set", { resource: p.resource, audience: "me" });
  await admin.refused("access.shares_of", { resource: p.resource }, /\.not_found/, "an admin reads a project that is only its maker\x27s");
  await admin.refused("access.audience_set", { resource: p.resource, audience: "space" }, /\.not_found/, "an admin opens a project that is only its maker\x27s");
});

test("a copy of the admin role is told it cannot limit, and nothing changes", async () => {
  const p = await project("Office lease");
  await head.refused("access.audience_set", { resource: p.resource, audience: "added" }, /^permission\.no_grant/, "a copied role limits it and loses it");
  assert.notEqual(await reach(sana, p.id), "none", "nothing changed");
  assert.notEqual(await reach(head, p.id), "none", "they still hold it");
});
