// On a running Vyre: an agent that made a project can lead it when the person says so, by hand or with a yes on the agent's own request. A project is never left without somebody who leads it, and an agent that made the
// project can be taken off it.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, clock, connect, newAgent, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { chat, holds, ok, turn, type Hold } from "./support/turn-kit.ts";

let dir: string;
let d: Awaited<ReturnType<typeof boot>>;
let mila: string;
let plain: string;
let hidden: string;
before(async () => {
  dir = seededDir();
  const session = (h: Record<string, string | undefined>) => {
    const noah = h["authorization"] === "Bearer usr_noah";
    return { space: "spc_core", principal: { kind: "person", id: noah ? "usr_noah" : "usr_olivia" }, device: "mac" };
  };
  d = await boot(dir, standIn as never, undefined, { session } as never);
  await connect(d);
  mila = (await ok<{ agent: { agentId: string } }>(d, "agents.create", { name: "Mila", role: "Help.", sharing: "me", idempotencyKey: "leads-mila" })).agent.agentId;
  // the person's own assistant may ask for a role; any other agent is refused at once
  await ok(d, "agents.set_chief", { agentId: mila, idempotencyKey: "leads-chief" });
  plain = (await newAgent(d, "Rolf")).id;
  const r = await fetch(`${d.url}/v1/agents/create`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer usr_noah" },
    body: JSON.stringify({ name: "Noahs secret helper", role: "Help.", sharing: "me", idempotencyKey: "leads-hidden" }),
  });
  assert.equal(r.status, 200);
  hidden = ((await r.json()) as { data: { agent: { agentId: string } } }).data.agent.agentId;
});
after(async () => {
  await d?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Member = { principal: string; role: string };
const members = async (projectId: string): Promise<Member[]> => (await ok<{ members: Member[] }>(d, "projects.members.list", { projectId })).members;
const roles = async (projectId: string): Promise<string[]> => (await members(projectId)).map((m) => `${m.principal.slice(0, 4)}${m.role}`).sort();
const set = (projectId: string, principal: string, role: string) => call(d, "projects.members.set", { projectId, principal, role, idempotencyKey: `${projectId}-${principal}-${role}-${clock.t++}` });

/** Mila makes the project and names itself as the lead: it comes in as a member and the person leads. */
async function made(title: string, by = mila): Promise<{ projectId: string; me: string; chatId: string }> {
  clock.t += 1000;
  const chatId = await chat(d, by, "auto");
  await turn(d, chatId, by, "projects_create", { type: "project", title, idempotencyKey: `leads-${title}`, lead: by });
  const p = await waitFor(async () => (await ok<{ projects: { projectId: string; title: string }[] }>(d, "projects.list", {})).projects.find((x) => x.title === title) ?? null);
  assert.deepEqual(await roles(p.projectId), ["agt_member", "usr_lead"]);
  return { projectId: p.projectId, me: (await members(p.projectId)).find((m) => m.role === "lead")!.principal, chatId };
}
const asks = async (chatId: string, input: Record<string, unknown>): Promise<Hold> => {
  const said = await turn(d, chatId, mila, "projects_members_set", input);
  const asked = typeof said === "string" ? (await holds(d))[0] : said;
  assert.equal(asked?.capName, "projects.members.set", JSON.stringify(said).slice(0, 3000));
  return asked!;
};
const yes = (h: Hold) => call(d, "tasks.act", { taskId: h.taskId, action: "approve", idempotencyKey: `yes-${h.taskId}` });

test("the person makes it the lead by hand, and steps down only after that", async () => {
  const { projectId, me } = await made("Harbour days");
  const alone = await set(projectId, me, "member");
  assert.equal(alone.status, 422, JSON.stringify(alone.data));
  assert.match(JSON.stringify(alone.data), /Choose who leads this project first/);
  assert.deepEqual(await roles(projectId), ["agt_member", "usr_lead"]);
  const up = await set(projectId, mila, "lead");
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.deepEqual(await roles(projectId), ["agt_lead", "usr_lead"]);
  const down = await set(projectId, me, "member");
  assert.equal(down.status, 200, JSON.stringify(down.data));
  assert.deepEqual(await roles(projectId), ["agt_lead", "usr_member"]);
});

test("it asks to lead: nothing changes before the yes, and the yes makes it so", async () => {
  const { projectId, chatId } = await made("Summer sale");
  const asked = await asks(chatId, { projectId, principal: mila, role: "lead", idempotencyKey: "sale-up" });
  assert.deepEqual(await roles(projectId), ["agt_member", "usr_lead"]);
  const said = await yes(asked);
  assert.equal(said.status, 200, JSON.stringify(said.data));
  assert.deepEqual(await roles(projectId), ["agt_lead", "usr_lead"]);
});

test("it asks to take the person down while nobody else leads: also after a yes the person still leads", async () => {
  const { projectId, me, chatId } = await made("New brochure");
  await yes(await asks(chatId, { projectId, principal: me, role: "member", idempotencyKey: "brochure-down" }));
  assert.deepEqual(await roles(projectId), ["agt_member", "usr_lead"]);
});

test("the person takes it off the project it made", async () => {
  const { projectId } = await made("Garden fair");
  const off = await call(d, "projects.members.remove", { projectId, principal: mila });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  assert.deepEqual(await roles(projectId), ["usr_lead"]);
});

test("an agent that is not the person's assistant is refused the lead at once, and nobody is asked", async () => {
  const { projectId, chatId } = await made("Winter market", plain);
  const said = await turn(d, chatId, plain, "projects_members_set", { projectId, principal: plain, role: "lead", idempotencyKey: "market-up" });
  assert.match(typeof said === "string" ? said : JSON.stringify(said), /permission\.no_grant/);
  assert.deepEqual(await roles(projectId), ["agt_member", "usr_lead"]);
});

test("an agent names a lead that does not exist, or one its person can not see: the same answer, no name, no project", async () => {
  const answers: string[] = [];
  for (const [title, lead] of [["Ghost ship", "agt_00000000000000000000000000000000"], ["Secret ship", hidden]] as const) {
    clock.t += 1000;
    const chatId = await chat(d, mila, "auto");
    const said = await turn(d, chatId, mila, "projects_create", { type: "project", title, idempotencyKey: `leads-${title}`, lead });
    assert.equal(typeof said, "string", `nobody is asked: ${JSON.stringify(said)}`);
    assert.match(String(said), /TOOL RESULT failed/);
    assert.doesNotMatch(String(said), /secret helper/i);
    answers.push(String(said).replaceAll(lead, "X"));
    assert.equal((await ok<{ projects: { title: string }[] }>(d, "projects.list", {})).projects.some((p) => p.title === title), false);
  }
  assert.equal(answers[0], answers[1]);
});

test("the only lead can not be taken off; once somebody else leads, they can", async () => {
  const { projectId, me } = await made("Night market");
  const off = await call(d, "projects.members.remove", { projectId, principal: me });
  assert.equal(off.status, 422, JSON.stringify(off.data));
  assert.match(JSON.stringify(off.data), /Choose who leads this project first/);
  assert.deepEqual(await roles(projectId), ["agt_member", "usr_lead"]);
  await set(projectId, mila, "lead");
  assert.equal((await call(d, "projects.members.remove", { projectId, principal: me })).status, 200);
  assert.deepEqual(await roles(projectId), ["agt_lead"]);
});

test("the agent that leads it alone is deleted: the person whose project it is leads it again, and can not step down for the deleted one", async () => {
  const { projectId, me } = await made("Spring fair");
  const helper = (await newAgent(d, "Shortlived")).id;
  assert.equal((await set(projectId, helper, "lead")).status, 200);
  assert.equal((await set(projectId, me, "member")).status, 200);
  await ok(d, "agents.delete", { agentId: helper, idempotencyKey: "leads-delete" });
  await waitFor(async () => (await members(projectId)).some((m) => m.principal === me && m.role === "lead") || null);
  const down = await set(projectId, me, "member");
  assert.equal(down.status, 422, JSON.stringify(down.data));
});

test("the other lead is suspended: the last one who can lead does not step down and is not taken off", async () => {
  const { projectId, me } = await made("Lantern walk");
  assert.equal((await set(projectId, "usr_tess", "lead")).status, 200);
  await ok(d, "members.suspend", { personId: "usr_tess", idempotencyKey: "leads-suspend" });
  const down = await set(projectId, me, "member");
  assert.equal(down.status, 422, JSON.stringify(down.data));
  assert.match(JSON.stringify(down.data), /Choose who leads this project first/);
  assert.equal((await call(d, "projects.members.remove", { projectId, principal: me })).status, 422);
  assert.equal((await members(projectId)).find((m) => m.principal === me)?.role, "lead");
});

for (const how of ["step down", "are taken off"] as const)
  test(`two leads ${how} in the same moment: one of them still leads`, async () => {
    const { projectId, me } = await made(`Kite day, both ${how}`);
    assert.equal((await set(projectId, "usr_sana", "lead")).status, 200);
    const go = (principal: string) => (how === "step down" ? set(projectId, principal, "member") : call(d, "projects.members.remove", { projectId, principal }));
    const both = await Promise.all([go(me), go("usr_sana")]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 422], JSON.stringify(both.map((r) => r.data)));
    assert.equal((await members(projectId)).filter((m) => m.role === "lead").length, 1);
  });

const crew = async (projectId: string, name: string): Promise<string> => {
  const { group } = await ok<{ group: { id: string } }>(d, "access.groups.create", { name, members: [], idempotencyKey: `crew-${name}` });
  const up = await set(projectId, group.id, "lead");
  assert.equal(up.status, 200, JSON.stringify(up.data));
  return group.id;
};

test("a group leads too and is deleted: the last person does not step down and is not taken off", async () => {
  const { projectId, me } = await made("Barn dance");
  await ok(d, "access.groups.delete", { groupId: await crew(projectId, "Night crew") });
  const down = await set(projectId, me, "member");
  assert.equal(down.status, 422, JSON.stringify(down.data));
  assert.equal((await call(d, "projects.members.remove", { projectId, principal: me })).status, 422);
  assert.equal((await members(projectId)).find((m) => m.principal === me)?.role, "lead");
});

test("a group leads alone, with nobody in it, and is deleted: the person whose project it is leads it again", async () => {
  const { projectId, me } = await made("Boat race");
  const group = await crew(projectId, "Day crew");
  assert.equal((await set(projectId, me, "member")).status, 200, "a group that is there counts, also when it is empty");
  await ok(d, "access.groups.delete", { groupId: group });
  await waitFor(async () => (await members(projectId)).some((m) => m.principal === me && m.role === "lead") || null);
});
