// Permission exceptions on a live Server Space (owner, 3 Nov 2026: "per person exceptions too ... flexible ... connect it all properly"). An Allow and a Deny on a member and on a guest, a
// group exception and a person's own beating it, the Owner never restricted, an admin unable to give more than they hold, an end that lapses on its own with an audit row, and an outside agent
// acting for a restricted person refused. Every answer is the same one the gateway, identity.whoami's permissions and the app's gates read.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";
import { outsideAgent, tool } from "./support/vault-matrix.ts";

let h: Hour;
let m: Person; // Aina, Member
let b: Person; // Boris, Member
let g: Person; // Gus, Guest
let a: Person; // Maya, Admin
const roles: Record<string, string> = {};
async function inviteAs(role: string, email: string): Promise<string> {
  const inv = await h.owner.call("members.invites.create", { role: roles[role]!, email });
  return decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!);
}
const perms = async (p: Person): Promise<string[]> => (await p.call("identity.whoami")).permissions as string[];
const set = (by: Person, input: Record<string, unknown>) =>
  by.call("access.exceptions.set", { idempotencyKey: `x-${Math.random()}`, ...input });

before(async () => {
  h = await bootHour("exc");
  for (const r of (await h.owner.call("access.roles.list")).roles as { id: string; name: string }[])
    roles[r.name] = r.id;
  m = h.person("Aina", "aina", "aina@firm.test", "aina horse battery staple 9");
  b = h.person("Boris", "boris", "boris@firm.test", "boris horse battery staple 9");
  g = h.person("Gus", "gus", "gus@firm.test", "gus horse battery staple 9");
  a = h.person("Maya", "maya", "maya@firm.test", "maya horse battery staple 9");
  await join(h, m, await invite(h, m.email), { device: "web" });
  await join(h, b, await invite(h, b.email), { device: "web" });
  await join(h, g, await inviteAs("Guest", g.email), { device: "web" });
  await join(h, a, await inviteAs("Admin", a.email), { device: "web" });
});
after(async () => {
  await h?.stop();
});

test("a Deny on a member: her own automations are refused, whoami drops the permission, and removing it gives them back", async () => {
  const x = (
    await set(h.owner, {
      subject: { kind: "person", id: m.personId },
      perms: ["automations.personal"],
      effect: "deny",
      why: "First week",
    })
  ).exception;
  assert.ok(!(await perms(m)).includes("automations.personal"));
  await m.refused(
    "automations.create",
    { name: "Nope", definition: { triggers: [{ key: "manual" }], nodes: [] } },
    /^permission\.role_lacks_permission$/,
    "a Deny exception takes it away",
  );
  const why = await h.owner.call("access.exceptions.explain", { principal: m.personId, perm: "automations.personal" });
  assert.equal(why.allowed, false);
  assert.match(why.words, /^Exception set by Ilian on .*, overrides Member: Allowed\. Reason: First week$/);
  await h.owner.call("access.exceptions.remove", { exceptionId: x.exceptionId });
  assert.ok((await perms(m)).includes("automations.personal"));
  await m.call("automations.create", { name: "Back", definition: { triggers: [{ key: "manual" }], nodes: [] } });
});

test("an Allow on a member: she promotes her own automation to the Space, which her role alone does not allow", async () => {
  const made = await m.call("automations.create", {
    name: "Intake",
    definition: { triggers: [{ key: "manual" }], nodes: [] },
  });
  await m.refused(
    "automations.promote",
    { automationId: made.automation.id, confirm: true },
    /^permission\./,
    "the Member role does not share to the Space",
  );
  const x = (
    await set(h.owner, { subject: { kind: "person", id: m.personId }, perms: ["automations.space"], effect: "allow" })
  ).exception;
  assert.ok((await perms(m)).includes("automations.space"));
  assert.equal(
    (await m.call("automations.promote", { automationId: made.automation.id, confirm: true })).automation.kind,
    "space",
  );
  await h.owner.call("access.exceptions.remove", { exceptionId: x.exceptionId });
});

test("a guest: an Allow lets him make folders in the folder shared with him, and his own Deny beats the group's Allow", async () => {
  const roots = (await h.owner.call("files.tree", {})).roots as Array<{ folderId?: string; kind: string }>;
  const folder = (
    await h.owner.call("files.folder.create", {
      name: "Client upload",
      parentId: roots.find((r) => r.kind === "folder" && r.folderId)!.folderId,
    })
  ).folder.folderId as string;
  await h.owner.call("access.share", {
    resource: { type: "folder", id: folder },
    subject: { kind: "person", id: g.personId },
    level: "edit",
    idempotencyKey: "share-g",
  });
  await g.refused(
    "files.folder.create",
    { name: "Mine", parentId: folder },
    /^permission\.role_lacks_permission$/,
    "a Guest holds no permission of his own",
  );
  const team = (
    await h.owner.call("access.groups.create", {
      name: "Clients",
      members: [{ kind: "person", id: g.personId }],
      idempotencyKey: "grp-c",
    })
  ).group.id as string;
  await set(h.owner, { subject: { kind: "group", id: team }, perms: ["files.write"], effect: "allow" });
  assert.ok((await perms(g)).includes("files.write"), "the group's Allow reaches him");
  await g.call("files.folder.create", { name: "Mine", parentId: folder });
  await set(h.owner, {
    subject: { kind: "person", id: g.personId },
    perms: ["files.write"],
    effect: "deny",
    why: "Contract paused",
  });
  assert.ok(!(await perms(g)).includes("files.write"), "his own Deny beats the group's Allow");
  await g.refused(
    "files.folder.create",
    { name: "Again", parentId: folder },
    /^permission\.role_lacks_permission$/,
    "a person's exception beats a group's",
  );
});

test("a group Deny takes a permission from its members; a member's own Allow beats it; the Owner is never restricted", async () => {
  const team = (
    await h.owner.call("access.groups.create", {
      name: "New starters",
      members: [
        { kind: "person", id: m.personId },
        { kind: "person", id: b.personId },
      ],
      idempotencyKey: "grp-n",
    })
  ).group.id as string;
  await set(h.owner, { subject: { kind: "group", id: team }, area: "agents", effect: "deny" });
  await b.refused(
    "agents.create",
    { name: "Bot", role: "x" },
    /^permission\.role_lacks_permission$/,
    "the group's Deny reaches its members",
  );
  await set(h.owner, { subject: { kind: "person", id: m.personId }, perms: ["agents.create"], effect: "allow" });
  await m.call("agents.create", { name: "Aina's bot", role: "Helps." });
  await h.owner.refused(
    "access.exceptions.set",
    {
      subject: { kind: "person", id: h.owner.personId },
      perms: ["agents.create"],
      effect: "deny",
      idempotencyKey: "own",
    },
    /^permission\.role_lacks_permission$/,
    "the Owner can't be restricted",
  );
  await h.owner.call("access.groups.add_member", { groupId: team, member: { kind: "person", id: h.owner.personId } });
  await h.owner.call("agents.create", { name: "Owner bot", role: "x" });
});

test("an admin gives only what they hold: with automations.space taken from her, Maya cannot give it to Boris", async () => {
  await set(h.owner, { subject: { kind: "person", id: a.personId }, perms: ["automations.space"], effect: "deny" });
  const err = await a.refused(
    "access.exceptions.set",
    {
      subject: { kind: "person", id: b.personId },
      perms: ["automations.space"],
      effect: "allow",
      idempotencyKey: "over",
    },
    /^permission\.role_lacks_permission$/,
    "an admin cannot give more than they hold",
  );
  assert.match(err.message, /only what you hold yourself/);
  await set(a, { subject: { kind: "person", id: b.personId }, perms: ["automations.space"], effect: "deny" }); // a restriction is never more than you hold
});

test("an end lapses on its own: the kernel stops honouring it at its end, and the lapse removes it with an audit row", async () => {
  const until = Date.now() + 1500;
  await set(h.owner, {
    subject: { kind: "person", id: b.personId },
    perms: ["journeys.manage"],
    effect: "allow",
    until,
  });
  assert.ok((await perms(b)).includes("journeys.manage"));
  await new Promise((r) => setTimeout(r, 1700));
  assert.ok(!(await perms(b)).includes("journeys.manage"), "past its end it no longer counts");
  await h.d.hooks!.runPeriodic("access.exceptions_lapse");
  const left = (await h.owner.call("access.exceptions.list", { subject: { kind: "person", id: b.personId } }))
    .exceptions as Array<{ perms: string[] }>;
  assert.ok(!left.some((x) => x.perms.includes("journeys.manage")), "the lapse removed it");
  const rows = (await h.owner.call("audit.list", { q: "access.exceptions.lapse" })).rows as Array<{ action: string }>;
  assert.ok(
    rows.some((r) => r.action === "access.exceptions.lapse"),
    `the audit log has the lapse: ${JSON.stringify(rows.slice(0, 3))}`,
  );
});

test("an outside agent acting for a restricted person is refused what she is refused", async () => {
  await set(h.owner, { subject: { kind: "person", id: m.personId }, perms: ["automations.personal"], effect: "deny" });
  const agent = await outsideAgent(h.d, m.token!, false);
  const t = await tool(agent.c, "automations_create", {
    name: "From my agent",
    definition: { triggers: [{ key: "manual" }], nodes: [] },
    idempotencyKey: "agent-a",
  });
  assert.equal(t.isError, true, t.text);
  assert.match(t.text, /person you act for cannot do this either/i, t.text);
});

test("Own only: an admin keeps her own sites and loses production; it is one exception, Allow on the own part and Not allowed on the Space part", async () => {
  const x = (
    await set(h.owner, {
      subject: { kind: "person", id: a.personId },
      area: "sites",
      effect: "own",
      why: "Staging only this month",
    })
  ).exception;
  assert.deepEqual([x.effect, x.own], ["own", ["sites.deploy"]]);
  const mine = await perms(a);
  assert.ok(
    mine.includes("sites.deploy") && !mine.includes("sites.promote"),
    "her own sites stay, production is refused",
  );
  await h.owner.refused(
    "access.exceptions.set",
    { subject: { kind: "person", id: a.personId }, area: "records", effect: "own", idempotencyKey: "own-none" },
    /^validation\.bad_input$/,
    "Own only is offered only where an action has an own and a Space part",
  );
});

test("an agent acting for a person follows her Allow exception, within what an agent may ever hold", async () => {
  // checked on something both hold: an agent Aina owns (the outside agent holds Edit on the Space; she owns it), so only the permission decides
  const mine = (await m.call("agents.create", { name: "Aina's checker", role: "Checks." })).agent.agentId as string;
  const agent = await outsideAgent(h.d, m.token!, false);
  // Aina asks: both agents are private to her, and to anybody else, the owner too, they do not exist
  const check = async (perm: string, by: Person = m) =>
    (
      await by.call("access.check", {
        principal: { kind: "agent", id: agent.agentId },
        actingFor: { kind: "person", id: m.personId },
        resource: { type: "agent", id: mine },
        action: { level: "view", perm },
      })
    ).decision.effect as string;
  // only who manages access may ask what another may do, so she holds that first
  await set(h.owner, { subject: { kind: "person", id: m.personId }, perms: ["access.manage"], effect: "allow" });
  assert.ok((await perms(m)).includes("access.manage"), "Aina holds it herself");
  // renaming a journey needs this one permission and nothing else (making one also makes a record type, which is another permission)
  const journey = (await h.owner.call("journeys.create", { name: "Intake", subjectType: "contact" })).journey as { id: string };
  const renames = (name: string) => tool(agent.c, "journeys_rename", { journeyId: journey.id, name, idempotencyKey: `agent-${name}` });
  const before = await renames("Too early");
  assert.equal(before.isError, true, before.text);
  assert.match(before.text, /person you act for cannot do this either/i, before.text);
  assert.equal(await check("journeys.manage"), "deny", "neither her role nor her agent's carries it");
  await set(h.owner, { subject: { kind: "person", id: m.personId }, perms: ["journeys.manage"], effect: "allow" });
  assert.equal(await check("journeys.manage"), "allow", "her agent follows her Allow exception");
  await m.call("journeys.rename", { journeyId: journey.id, name: "By Aina" });
  const now = await renames("Client intake");
  assert.equal(now.isError, false, `her agent does it for real: ${now.text}`);
  assert.equal(await check("journeys.manage", h.owner), "deny", "the owner learns nothing of her private agent");
  assert.equal(
    await check("access.manage"),
    "deny",
    "an agent never holds what only an owner or admin carries, whatever its person holds",
  );
});

test("Ask an admin: held as a role holds it (the permission not given, labelled Ask an admin); never for a Guest", async () => {
  const x = (
    await set(h.owner, {
      subject: { kind: "person", id: b.personId },
      perms: ["records.create"],
      effect: "ask",
      why: "Ask before adding clients",
    })
  ).exception;
  assert.equal(x.effect, "ask");
  assert.ok(!(await perms(b)).includes("records.create"), "he no longer holds it");
  await h.owner.refused(
    "access.exceptions.set",
    { subject: { kind: "person", id: g.personId }, perms: ["files.write"], effect: "ask", idempotencyKey: "ask-guest" },
    /^validation\.bad_input$/,
    "a Guest cannot ask an admin",
  );
});
