// The Dashboard layout on a booted daemon, with the real access rules: a draft is its person's, an admin publishes, everyone reads the same page.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let member: Person;
let keys = 0;
const key = () => `db-${++keys}`;
interface Out {
  page?: { items: Array<{ name: string }>; links: unknown[] };
  mine: boolean;
  canPublish: boolean;
  zone: string;
  roles: Array<{ id: string; name: string }>;
  link: string;
}
const own = (cap: string, input: Record<string, unknown> = {}) => h.owner.call(cap, input) as Promise<unknown> as Promise<Out>;
const theirs = (cap: string, input: Record<string, unknown> = {}) => member.call(cap, input) as Promise<unknown> as Promise<Out>;
const item = (name: string) => ({ name, x: 25, y: 75.5, size: 48 });
const page = (...names: string[]) => ({ items: names.map(item), links: [] });
const codeOf = async (who: Person | Hour["owner"], cap: string, input: Record<string, unknown>): Promise<string> => {
  const r = await who.attempt(cap, { idempotencyKey: key(), ...input });
  return r.ok ? "ok" : String((r.error as { code: string }).code);
};

before(async () => {
  h = await bootHour("dashboard");
  const roles = (await own("access.roles.list")).roles;
  const inv = await own("members.invites.create", { role: roles.find((r) => r.name === "Member")!.id, email: "dash@firm.test" });
  member = h.person("Dash Member", "dash", "dash@firm.test", "dash horse battery staple 9");
  await join(h, member, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
}, { timeout: 120_000 });
after(async () => {
  await h.stop();
});

test("a new company has no page, and the company's time zone", async () => {
  await own("spaces.timezone.set", { idempotencyKey: key(), timezone: "Asia/Bangkok" });
  assert.deepEqual(await theirs("dashboard.get"), { mine: false, canPublish: false, zone: "Asia/Bangkok" });
  assert.equal((await own("dashboard.get")).canPublish, true);
});

test("a guest is kept out", async () => {
  const roles = (await own("access.roles.list")).roles;
  const inv = await own("members.invites.create", { role: roles.find((r) => r.name === "Guest")!.id, email: "gus@firm.test" });
  const gus = h.person("Gus Guest", "gus", "gus@firm.test", "gus horse battery staple 9");
  await join(h, gus, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
  assert.equal(await codeOf(gus, "dashboard.get", {}), "permission.no_grant");
});

test("a draft is only its person's, and a member cannot publish it", async () => {
  await theirs("dashboard.save", { idempotencyKey: key(), page: page("Theirs") });
  const mine = await theirs("dashboard.get");
  assert.deepEqual([mine.mine, mine.page], [true, page("Theirs")]);
  assert.equal((await own("dashboard.get")).page, undefined);
  assert.equal(await codeOf(member, "dashboard.publish", {}), "permission.no_grant");
});

test("an admin publishes and everyone reads it; a member's draft stays over it until dropped", async () => {
  assert.equal(await codeOf(h.owner, "dashboard.publish", {}), "validation.precondition_failed");
  await own("dashboard.save", { idempotencyKey: key(), page: page("Booked call", "Fees") });
  await own("dashboard.publish", { idempotencyKey: key() });
  const after = await own("dashboard.get");
  assert.deepEqual([after.mine, after.page], [false, page("Booked call", "Fees")]);
  assert.deepEqual((await theirs("dashboard.get")).page, page("Theirs"));
  await theirs("dashboard.discard", { idempotencyKey: key() });
  assert.deepEqual((await theirs("dashboard.get")).page, page("Booked call", "Fees"));
  const events = (await member.call("events.since", { after: 0, limit: 1000 })) as { events: Array<{ type: string }> };
  assert.equal(events.events.filter((e) => e.type === "dashboard.published").length, 1);
});

test("a page that does not hold together is refused", async () => {
  assert.equal(await codeOf(h.owner, "dashboard.save", { page: page("Fees", "fees") }), "validation.precondition_failed");
  assert.equal(
    await codeOf(h.owner, "dashboard.save", { page: { items: [item("Fees")], links: [{ from: "Fees", to: "Nothing", verb: "" }] } }),
    "validation.precondition_failed",
  );
});
