// What a TV is told about who keeps a number, on a booted daemon over the TV's own address: an agent of this company, or nobody.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, join } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

let h: Hour;
let keys = 0;
const key = () => `tvk-${++keys}`;
const own = <T = { id: string; suggestionId: string }>(cap: string, input: Record<string, unknown> = {}) => h.owner.call(cap, input) as Promise<T>;

before(async () => {
  h = await bootHour("tv-keeper");
}, { timeout: 120_000 });
after(async () => {
  await h.stop();
});

test("the TV is told who keeps a number only when it is one of the company's agents", async () => {
  const real = (await own<{ agent: { agentId: string } }>("agents.create", { idempotencyKey: key(), name: "Vera" })).agent.agentId;
  const onlyMe = (await own<{ agent: { agentId: string } }>("agents.create", { idempotencyKey: key(), name: "Nils", sharing: "me" })).agent.agentId;
  const projectId = (await own<{ projectId: string }>("projects.create", { type: "project", title: "Quiet work", idempotencyKey: key() })).projectId;
  const inProject = (await own<{ agent: { agentId: string } }>("agents.create", { idempotencyKey: key(), name: "Pia", projectId })).agent.agentId;
  const keepers = { real, onlyMe, inProject, words: "Harbor Dental, Jane Roe, +1 555 0100", dressed: "agt_Harbor Dental, Jane Roe", nobody: undefined };
  let at = 0;
  for (const [name, keeper] of Object.entries(keepers)) {
    const type = `thing${++at}`;
    await own("schema.apply", {
      idempotencyKey: key(),
      ops: [{ op: "type.create", type, def: { title: type, plural: `${type}s`, icon: "table", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }] } }],
    });
    const s = await own("numbers.suggest", { idempotencyKey: key(), name, sentence: "How many", rule: { kind: "records", type }, ...(keeper ? { keeper } : {}) });
    await own("numbers.approve", { idempotencyKey: key(), name, suggestionId: s.suggestionId });
    await own("tv.add", { idempotencyKey: key(), slide: { kind: "number", number: name } });
  }
  const base = `http://127.0.0.1:${h.d.port}`;
  const tv = (await (await fetch(`${base}/tv/start`, { method: "POST" })).json()) as { code: string; secret: string };
  await own("tv.pair", { idempotencyKey: key(), code: tv.code });
  await h.d.hooks!.pump();
  const got = (await (await fetch(`${base}/tv/slides`, { headers: { "x-tv-key": tv.secret } })).json()) as {
    slides: Array<{ number: string; figure: { keeper?: string } }>;
  };
  const told = Object.fromEntries(got.slides.map((s) => [s.number, s.figure.keeper]));
  assert.deepEqual(told, { real, onlyMe: undefined, inProject: undefined, words: undefined, dressed: undefined, nobody: undefined });
});

test("a member asking whether the company holds an agent cannot tell an only-me agent from one that never was", async () => {
  const make = async (name: string, sharing?: "me") =>
    (await own<{ agent: { agentId: string } }>("agents.create", { idempotencyKey: key(), name, ...(sharing ? { sharing } : {}) })).agent.agentId;
  const whole = await make("Wren");
  const onlyMe = await make("Orla", "me");
  const roles = (await own<{ roles: Array<{ id: string; name: string }> }>("access.roles.list")).roles;
  const inv = await own<{ link: string }>("members.invites.create", { role: roles.find((r) => r.name === "Member")!.id, email: "bea@firm.test" });
  const bea = h.person("Bea Birch", "bea", "bea@firm.test", "bea horse battery staple 9");
  await join(h, bea, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
  await h.d.hooks!.pump();
  const ask = (agentId: string) => bea.call("access.company_holds", { agentId });
  assert.deepEqual(await ask(whole), { holds: true });
  assert.deepEqual(await ask(onlyMe), await ask("agt_0000000000000000000000000000000"));
  assert.deepEqual(await ask(onlyMe), { holds: false });
});
