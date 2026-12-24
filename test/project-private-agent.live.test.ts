// Who may bring an agent into a project (lead, 22 Dec 2026), on a booted server: only somebody who may use that agent. Knowing it is not enough: a private agent that sits in a channel is known to
// everybody there, and is still its person's. Whoever may not use it reads what they would read about an agent that never was, and nothing in the project changes.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person, cal: Person;
let diary = "", calsProject = "";
const NEVER = `agt_${"0".repeat(32)}`;
const key = () => globalThis.crypto.randomUUID();

before(async () => {
  h = await bootHour("projagent");
  bea = h.person("Bea", "bea", "bea@firm.test", "bea horse battery staple 9");
  cal = h.person("Cal", "cal", "cal@firm.test", "cal horse battery staple 9");
  for (const p of [bea, cal]) await join(h, p, await invite(h, p.email), { device: "web" });
  diary = ((await bea.call("agents.create", { name: "Diary", role: "Help.", sharing: "me", idempotencyKey: key() })).agent as { agentId: string }).agentId;
  calsProject = (await cal.call("projects.create", { type: "project", title: "Office move", idempotencyKey: key() })).projectId as string;
});
after(async () => {
  await h?.stop();
});

const members = async (who: Person, projectId: string): Promise<string[]> =>
  ((await who.call("projects.members.list", { projectId })).members as { principal: string; role: string }[]).map((m) => `${m.principal} ${m.role}`).sort();
/** All that the person reads of a refusal, but the number of the call. */
const said = async (who: Person, cap: string, input: Record<string, unknown>, id: string): Promise<string> => {
  const r = (await who.attempt(cap, { ...input, idempotencyKey: key() })) as { ok: boolean; error?: Record<string, unknown> };
  assert.equal(r.ok, false, `${cap} was refused`);
  return JSON.stringify(r.error, (k, v: unknown) => (k === "traceId" ? undefined : v)).replaceAll(id, "<it>");
};
async function nobodyElseBringsItIn(when: string): Promise<void> {
  const was = await members(cal, calsProject);
  const doors: [string, string, (id: string) => Record<string, unknown>][] = [
    ["as a member", "projects.members.set", (id) => ({ projectId: calsProject, principal: id, role: "member" })],
    ["as the lead", "projects.members.set", (id) => ({ projectId: calsProject, principal: id, role: "lead" })],
    ["leading a new project", "projects.create", (id) => ({ type: "project", title: "Quiet", lead: id })],
    ["in a new project", "projects.create", (id) => ({ type: "project", title: "Quiet", members: [{ principal: id, role: "member" }] })],
  ];
  for (const [what, cap, input] of doors)
    assert.equal(await said(cal, cap, input(diary), diary), await said(cal, cap, input(NEVER), NEVER), `${when}, ${what}: like an agent that never was`);
  assert.deepEqual(await members(cal, calsProject), was, `${when}: the project has the same people and the same lead`);
  const all = (await cal.call("projects.list", {})).projects as { title?: string }[];
  assert.equal(JSON.stringify(all).includes("Quiet"), false, `${when}: no project was left behind`);
}

test("somebody who does not know a private agent can not bring it into a project", () => nobodyElseBringsItIn("a stranger"));

test("somebody who only knows it from a channel can not either", async () => {
  await bea.call("channels.create", { name: "bea-and-cal", visibility: "invite", memberIds: [cal.personId], agentIds: [diary], idempotencyKey: key() });
  await nobodyElseBringsItIn("beside it in a channel");
});

test("its own person brings it in, and whoever manages the project can take it out again", async () => {
  const projectId = (await bea.call("projects.create", { type: "project", title: "Bea's garden", idempotencyKey: key() })).projectId as string;
  await bea.call("projects.members.set", { projectId, principal: diary, role: "member", idempotencyKey: key() });
  await bea.call("projects.members.set", { projectId, principal: cal.personId, role: "lead", idempotencyKey: key() });
  assert.ok((await members(bea, projectId)).includes(`${diary} member`));
  await cal.call("projects.members.remove", { projectId, principal: diary, idempotencyKey: key() });
  assert.equal((await members(bea, projectId)).some((m) => m.startsWith(diary)), false);
});

test("an agent somebody was let use can lead their project", async () => {
  await bea.call("access.share", { resource: { type: "agent", id: diary }, subject: { kind: "person", id: cal.personId }, level: "use" });
  await cal.call("projects.members.set", { projectId: calsProject, principal: diary, role: "lead", idempotencyKey: key() });
  assert.ok((await members(cal, calsProject)).includes(`${diary} lead`));
});
