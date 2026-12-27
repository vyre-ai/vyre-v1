// On a booted server: whoever made a project and is taken out of it by somebody else manages it no more, and the project belongs to whoever took them out. Who leaves by themselves can come back.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

const OLIVIA = "usr_olivia";
const MIA = "usr_mia";
const NOAH = "usr_noah";
const SANA = "usr_sana";
type Made = { projectId: string; recordId: string; folderId: string; channelId: string };
let w: Awaited<ReturnType<typeof world>>;
let key = 0;
before(async () => {
  w = await world();
});
after(async () => {
  await w?.stop();
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await w.d.hooks?.pump?.();
};
const status = async (who: string, cap: string, input: Record<string, unknown>): Promise<number> => {
  const r = await fetch(`${w.d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `out-${++key}`, ...input }),
  });
  await r.text();
  return r.status;
};
/** Noah makes it, and Mia leads it with Noah. */
async function made(closed: boolean): Promise<Made> {
  const { projectId } = await okAs(w.d, NOAH, "projects.create", { type: "project", title: `Harbour ${++key}` });
  const { project } = await okAs(w.d, NOAH, "projects.get", { projectId });
  if (closed)
    await okAs(w.d, NOAH, "access.audience_set", {
      resource: { type: "record", id: project.recordId },
      audience: "added",
    });
  await okAs(w.d, NOAH, "projects.members.set", { projectId, principal: MIA, role: "lead" });
  await settle();
  return project as Made;
}
const people = async (as: string, p: Made): Promise<string[]> =>
  (await okAs(w.d, as, "projects.members.list", { projectId: p.projectId })).members
    .map((m: { principal: string; role: string }) => `${m.principal}:${m.role}`)
    .sort();
const share = (id: string, type: string) => ({
  resource: { type, id },
  subject: { kind: "person", id: SANA },
  level: "view",
});

/** Noah has no say in it any more, and `by` has all of it. */
async function handedOver(p: Made, by: string, closed: boolean): Promise<void> {
  const tries: Array<[string, Record<string, unknown>]> = [
    ["projects.members.set", { projectId: p.projectId, principal: NOAH, role: "lead" }],
    ["projects.members.set", { projectId: p.projectId, principal: SANA, role: "member" }],
    ["projects.members.remove", { projectId: p.projectId, principal: MIA }],
    ["access.share", share(p.projectId, "project")],
    ["access.share", share(p.folderId, "folder")],
    ["access.share", share(p.recordId, "record")],
    ["access.share", share(p.channelId, "channel")],
  ];
  const got = [];
  for (const [cap, input] of tries) got.push(`${cap} ${(await status(NOAH, cap, input)) === 200 ? "done" : "refused"}`);
  assert.deepEqual(
    got,
    tries.map(([cap]) => `${cap} refused`),
    "what Noah can still do",
  );
  if (closed)
    assert.notEqual(
      await status(NOAH, "projects.get", { projectId: p.projectId }),
      200,
      "a closed project is closed to Noah",
    );
  await okAs(w.d, by, "projects.members.set", { projectId: p.projectId, principal: SANA, role: "member" });
  for (const [id, type] of [
    [p.projectId, "project"],
    [p.folderId, "folder"],
    [p.recordId, "record"],
  ] as const)
    await okAs(w.d, by, "access.share", share(id, type));
}

for (const closed of [false, true])
  test(`taken out of ${closed ? "a closed" : "an open"} project they made`, { timeout: 120_000 }, async () => {
    const p = await made(closed);
    await okAs(w.d, MIA, "projects.members.remove", { projectId: p.projectId, principal: NOAH });
    await settle();
    // the project is Mia's by itself now, not only by the role
    await okAs(w.d, MIA, "projects.members.set", { projectId: p.projectId, principal: OLIVIA, role: "lead" });
    await okAs(w.d, MIA, "projects.members.set", { projectId: p.projectId, principal: MIA, role: "member" });
    await handedOver(p, MIA, closed);
    assert.deepEqual(await people(MIA, p), [`${MIA}:member`, `${OLIVIA}:lead`, `${SANA}:member`]);
  });

test("taken out of its chat", { timeout: 120_000 }, async () => {
  const p = await made(true);
  await okAs(w.d, MIA, "projects.members.set", { projectId: p.projectId, principal: NOAH, role: "member" });
  await okAs(w.d, MIA, "projects.members.set", { projectId: p.projectId, principal: OLIVIA, role: "lead" });
  await settle();
  await okAs(w.d, OLIVIA, "channels.members.remove", { channelId: p.channelId, personId: NOAH });
  await settle();
  await handedOver(p, OLIVIA, true);
});

test("who leaves by themselves can come back", { timeout: 120_000 }, async () => {
  const p = await made(false);
  await okAs(w.d, NOAH, "projects.members.remove", { projectId: p.projectId, principal: NOAH });
  await settle();
  assert.deepEqual(await people(MIA, p), [`${MIA}:lead`]);
  await okAs(w.d, NOAH, "access.share", share(p.projectId, "project"));

  // and is out for good when somebody takes them out after that
  await okAs(w.d, MIA, "projects.members.remove", { projectId: p.projectId, principal: NOAH });
  await settle();
  await handedOver(p, MIA, false);
});

test("their agent leads it alone and they delete it: whoever took them out leads it, not they", { timeout: 120_000 }, async () => {
  const p = await made(false);
  const { agent } = await okAs(w.d, NOAH, "agents.create", { name: "Rolf", role: "Help.", sharing: "me", idempotencyKey: `out-${++key}` });
  await okAs(w.d, NOAH, "projects.members.set", { projectId: p.projectId, principal: agent.agentId, role: "lead" });
  await okAs(w.d, MIA, "projects.members.remove", { projectId: p.projectId, principal: NOAH });
  await okAs(w.d, MIA, "projects.members.set", { projectId: p.projectId, principal: MIA, role: "member" });
  await settle();
  assert.deepEqual(await people(MIA, p), [`${agent.agentId}:lead`, `${MIA}:member`], "the agent leads it alone");
  await okAs(w.d, NOAH, "agents.delete", { agentId: agent.agentId });
  await settle();
  const now = await people(MIA, p);
  assert.ok(now.includes(`${MIA}:lead`), now.join(", "));
  assert.ok(!now.some((x) => x.startsWith(NOAH)), now.join(", "));
});

/** Sana does not manage it after taking Noah out. What her own role lets her share, up to her own level, stays hers. */
async function notSanas(p: Made): Promise<void> {
  const tries: Array<[string, Record<string, unknown>]> = [
    ["projects.members.set", { projectId: p.projectId, principal: SANA, role: "lead" }],
    ...([[p.projectId, "project"], [p.folderId, "folder"], [p.recordId, "record"]] as const).flatMap(([id, type]): Array<[string, Record<string, unknown>]> => [
      ["access.share", { ...share(id, type), subject: { kind: "person", id: MIA }, level: "manage" }],
      ["access.audience_set", { resource: { type, id }, audience: "added" }],
    ]),
  ];
  const did = [];
  for (const [cap, input] of tries) if ((await status(SANA, cap, input)) === 200) did.push(`${cap} ${JSON.stringify(input)}`);
  assert.deepEqual(did, [], "what Sana can do now");
}

/** Noah makes a project out of Sana's closed chat and stays on it as a member; `lead` leads it. */
async function fromSanasChat(name: string, lead: string): Promise<Made> {
  const { channel } = await okAs(w.d, SANA, "channels.create", { name, visibility: "invite", memberIds: [NOAH, MIA], idempotencyKey: `out-${++key}` });
  await okAs(w.d, SANA, "access.share", { resource: { type: "channel", id: channel.channelId }, subject: { kind: "person", id: NOAH }, level: "manage" });
  const { projectId } = await okAs(w.d, NOAH, "projects.from_channel", { channelId: channel.channelId, idempotencyKey: `out-${++key}` });
  const { project } = await okAs(w.d, NOAH, "projects.get", { projectId });
  await okAs(w.d, NOAH, "projects.members.set", { projectId, principal: lead, role: "lead" });
  await okAs(w.d, NOAH, "projects.members.set", { projectId, principal: NOAH, role: "member" });
  await settle();
  return project as Made;
}

test("who only runs the chat takes them out: the project goes to its Lead", { timeout: 120_000 }, async () => {
  const p = await fromSanasChat("keeper-lead", MIA);
  await okAs(w.d, SANA, "channels.members.remove", { channelId: p.channelId, personId: NOAH });
  await settle();
  assert.ok(!(await people(MIA, p)).some((x) => x.startsWith(NOAH)));
  await notSanas(p);
  await okAs(w.d, MIA, "access.share", share(p.folderId, "folder"));
});

test("who only runs the chat takes them out, and an agent leads it alone: the project does not go to them", { timeout: 120_000 }, async () => {
  const { agent } = await okAs(w.d, NOAH, "agents.create", { name: "Rolf", role: "Help.", sharing: "me", idempotencyKey: `out-${++key}` });
  const p = await fromSanasChat("keeper-agent", agent.agentId);
  await okAs(w.d, NOAH, "projects.members.set", { projectId: p.projectId, principal: SANA, role: "member" });
  await okAs(w.d, NOAH, "projects.members.remove", { projectId: p.projectId, principal: MIA });
  await settle();
  await okAs(w.d, SANA, "channels.members.remove", { channelId: p.channelId, personId: NOAH });
  await settle();
  await notSanas(p);
  await okAs(w.d, OLIVIA, "access.share", share(p.projectId, "project"));
});

test("who was only lent the right to manage takes them out: the project goes to its Lead, and the lent right can be taken back", { timeout: 120_000 }, async () => {
  const p = await made(true);
  const lent = [[p.projectId, "project"], [p.recordId, "record"]] as const;
  for (const [id, type] of lent) await okAs(w.d, NOAH, "access.share", { ...share(id, type), level: "manage" });
  await okAs(w.d, SANA, "projects.members.remove", { projectId: p.projectId, principal: NOAH });
  await settle();
  for (const [id, type] of lent) await okAs(w.d, MIA, "access.unshare", { resource: { type, id }, subject: { kind: "person", id: SANA } });
  await notSanas(p);
});
