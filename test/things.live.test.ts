// The things the business is made of, on a booted daemon: every list is one, its links come from the lists, approved meanings name its kinds, and nobody sees more than their lists show them.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { assistantReady, bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let member: Person;
let guest: Person;
let keys = 0;
let now: number | undefined;
const key = () => `th-${++keys}`;
interface Thing {
  list: string;
  one: string;
  many: string;
  kinds: Array<{ name: string; sentence: string }>;
  links: Array<{ to: string; via: string }>;
  can: string[];
}
interface Out {
  things: Thing[];
  suggestionId: string;
  roles: Array<{ id: string; name: string }>;
  link: string;
}
const own = (cap: string, input: Record<string, unknown> = {}) => h.owner.call(cap, input) as Promise<unknown> as Promise<Out>;
const thing = async (as: Person, list: string) =>
  ((await as.call("numbers.things", {})) as unknown as Out).things.find((t) => t.list === list);
const paying = { kind: "records", type: "client", filter: { field: "status", op: "eq", value: "paying" } };

before(async () => {
  h = await bootHour("things", { now: () => now ?? Date.now() });
  const list = (type: string, title: string, fields: unknown[]) => ({
    op: "type.create",
    type,
    def: { title, plural: `${title}s`, icon: "table", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }, ...fields] },
  });
  await own("schema.apply", {
    idempotencyKey: key(),
    ops: [
      list("client", "Client", [{ key: "status", type: "text", title: "Status" }]),
      list("booking", "Booking", [{ key: "who", type: "relation", title: "Booked by", options: { target: "client", inverse: "bookings" } }]),
    ],
  });
  const roles = (await own("access.roles.list")).roles;
  const invite = async (role: string, email: string) => {
    const inv = await own("members.invites.create", { role: roles.find((r) => r.name === role)!.id, email });
    return decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!);
  };
  member = h.person("Thi Member", "thi", "thi@firm.test", "thi horse battery staple 9");
  await join(h, member, await invite("Member", "thi@firm.test"), { device: "web" });
  guest = h.person("Gus Guest", "gus", "gus@firm.test", "gus horse battery staple 9");
  await join(h, guest, await invite("Guest", "gus@firm.test"), { device: "web" });
}, { timeout: 120_000 });
after(async () => {
  await h.stop();
});

test("every list is a thing, with how it connects and what you may do with it", async () => {
  const booking = await thing(h.owner as unknown as Person, "booking");
  assert.equal(booking?.one, "Booking");
  assert.equal(booking?.many, "Bookings");
  assert.deepEqual(booking?.links, [{ to: "client", via: "Booked by" }]);
  assert.deepEqual(booking?.can, ["add", "change", "remove"]);
  const client = await thing(h.owner as unknown as Person, "client");
  assert.equal(client?.links[0]?.to, "booking");
  assert.deepEqual(client?.kinds, []);
});

test("a kind of thing appears only once an admin approves what it means", async () => {
  const said = "Somebody who pays us every month";
  const { suggestionId } = await own("numbers.suggest", { idempotencyKey: key(), name: "Customer", sentence: said, rule: paying });
  assert.deepEqual((await thing(member, "client"))?.kinds, []);
  await own("numbers.approve", { idempotencyKey: key(), name: "Customer", suggestionId });
  assert.deepEqual((await thing(member, "client"))?.kinds, [{ name: "Customer", sentence: said, version: 1 }]);
});

test("what can wait is brought up once, on Monday, to who can say yes", async () => {
  await own("numbers.suggest", { idempotencyKey: key(), name: "Lapsed client", sentence: "Stopped paying", rule: paying });
  const lines = async (as: Person) =>
    ((await as.call("notifications.list", {})) as unknown as { notifications: Array<{ kind: string; title: string }> })
      .notifications.filter((n) => n.kind === "numbers.review");
  const owner = h.owner as unknown as Person;
  const look = async (at: string) => {
    now = Date.parse(at);
    await h.d.hooks!.runPeriodic("numbers.weekly");
    await h.d.hooks!.pump();
  };
  await look("2027-01-03T12:00:00Z"); // a Sunday
  assert.deepEqual(await lines(owner), []);
  await look("2027-01-04T12:00:00Z");
  await look("2027-01-04T15:00:00Z");
  const told = await lines(owner);
  assert.equal(told.length, 1);
  assert.match(told[0]!.title, /A meaning waits for your yes on the Dashboard: Lapsed client/);
  assert.deepEqual(await lines(member), []);
});

test("a member shut out of one list sees neither it, its kinds nor a link into it", async () => {
  await own("access.audience_set", { idempotencyKey: key(), resource: { type: "record_type", id: "client" }, audience: "added" });
  assert.equal(await thing(member, "client"), undefined);
  const booking = await thing(member, "booking");
  assert.ok(booking);
  assert.deepEqual(booking.links, []);
  assert.doesNotMatch(JSON.stringify(await member.call("numbers.things", {})), /Customer|pays us/);
});

test("who was given no list gets no thing, and none of its meanings", async () => {
  const seen = JSON.stringify(await guest.call("numbers.things", {}));
  assert.doesNotMatch(seen, /client|Customer|pays us/i);
});
