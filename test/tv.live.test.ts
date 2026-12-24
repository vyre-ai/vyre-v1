// The TV's slides on a booted daemon, with the real access rules and the real numbers engine: an admin sets them, a member sees them, a guest does not.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let member: Person;
let guest: Person;
let keys = 0;
const key = () => `tv-${++keys}`;
interface Out {
  id: string;
  canChange: boolean;
  slides: Array<{ kind: string; figure?: { known: boolean; value?: number; ask?: string } }>;
  roles: Array<{ id: string; name: string }>;
  link: string;
  suggestionId: string;
}
const own = (cap: string, input: Record<string, unknown> = {}) => h.owner.call(cap, input) as Promise<unknown> as Promise<Out>;
const theirs = (cap: string, input: Record<string, unknown> = {}) => member.call(cap, input) as Promise<unknown> as Promise<Out>;
const codeOf = async (who: Person, cap: string, input: Record<string, unknown>): Promise<string> => {
  const r = await who.attempt(cap, { idempotencyKey: key(), ...input });
  return r.ok ? "ok" : String((r.error as { code: string }).code);
};
async function invited(role: string, who: string): Promise<Person> {
  const roles = (await own("access.roles.list")).roles;
  const inv = await own("members.invites.create", { role: roles.find((r) => r.name === role)!.id, email: `${who}@firm.test` });
  const p = h.person(`Tv ${role}`, who, `${who}@firm.test`, `${who} horse battery staple 9`);
  await join(h, p, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
  return p;
}

before(async () => {
  h = await bootHour("tv");
  member = await invited("Member", "mia");
  guest = await invited("Guest", "gil");
}, { timeout: 120_000 });
after(async () => {
  await h.stop();
});

test("an admin adds a number slide, and everyone who works here sees the engine's figure", async () => {
  const typed = { kind: "typed" };
  const s = await own("numbers.suggest", { idempotencyKey: key(), name: "revenue", sentence: "Money in", rule: typed });
  await own("numbers.approve", { idempotencyKey: key(), name: "revenue", suggestionId: s.suggestionId });
  await own("numbers.type", { idempotencyKey: key(), name: "revenue", value: 50000 });
  await own("tv.add", { idempotencyKey: key(), slide: { kind: "number", number: "revenue", period: "month" } });
  await own("tv.add", { idempotencyKey: key(), slide: { kind: "number", number: "nothing yet" } });
  const seen = await theirs("tv.show");
  assert.equal(seen.canChange, false);
  assert.equal(seen.slides[0]!.figure!.value, 50000);
  assert.equal(seen.slides[1]!.figure!.known, false);
  assert.match(seen.slides[1]!.figure!.ask!, /Where does this number live/);
});

test("a member can not change the TV, and a guest does not see it", async () => {
  assert.equal(await codeOf(member, "tv.add", { slide: { kind: "clock" } }), "permission.no_grant");
  assert.equal(await codeOf(guest, "tv.show", {}), "permission.no_grant");
});
