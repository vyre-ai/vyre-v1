// A person's own Assistant asks to add somebody to a project (lead, 6xm6b0v1): what the person is shown in Auto and in Never ask, on a real server.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir, standIn } from "./memory-live-kit.ts";
import { chat, turn } from "./support/turn-kit.ts";
import { PEOPLE } from "./vault-turn-asker-kit.ts";

const OLIVIA = "usr_olivia", MIA = "usr_mia", NOAH = "usr_noah";
type Card = { taskId: string };
type Data = { message: string; projectId: string; taskId: string; agent: { agentId: string }; folder: { id: string }; agentId: string; members: { principal: string; role: string }[]; lines: unknown[]; task: { blocks: unknown } };
type Reply = { status: number; data: Data };
type Server = Awaited<ReturnType<typeof boot>>;
let d: Server;
let asMia: Server;
let assistant: string;
let count = 0;

const as = async (who: string, cap: string, input: Record<string, unknown> = {}): Promise<Reply> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `la-${++count}`, ...input }),
  });
  const b = (await r.json()) as { data?: Data; error?: Data };
  return { status: r.status, data: (b.data ?? b.error ?? b) as Data };
};
const ok = async (who: string, cap: string, input: Record<string, unknown> = {}): Promise<Data> => {
  const r = await as(who, cap, input);
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
};
const roleOf = async (projectId: string, who: string): Promise<string | undefined> =>
  (await ok(OLIVIA, "projects.members.list", { projectId })).members.find((m) => m.principal === who)?.role;

/** The Assistant asks once, in a new chat of that mode: the card it made, or the words it was refused with. */
async function asks(mode: string, input: Record<string, unknown>): Promise<{ card: Card | null; said: string }> {
  clock.t += 1000;
  const c = await chat(asMia, assistant, mode as never);
  const got = await turn(asMia, c, assistant, "projects_members_set", { idempotencyKey: `ask-${++count}`, ...input });
  return typeof got === "string" ? { card: null, said: got } : { card: got as Card, said: "" };
}

before(async () => {
  const session = (h: Record<string, unknown>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : OLIVIA }, device: "mac" };
  };
  d = await boot(seededDir(), standIn as never, undefined, { session } as never);
  await connect(d);
  asMia = new Proxy(d, { get: (t, p) => (p === "token" ? MIA : Reflect.get(t, p, t)) });
  const folder = await ok(OLIVIA, "vault.folders.create", { name: "Team AI", scope: "shared" });
  await ok(OLIVIA, "providers.add", { providerKey: "openai", connection: "api_key", apiKey: "sk-test-leadasks-0123456789", scope: "shared", name: "Team OpenAI", folderId: folder.folder.id }); // secret-scan: fake
  assistant = (await ok(MIA, "agents.create", { name: "Mila", role: "Help.", sharing: "me" })).agent.agentId;
  await ok(MIA, "agents.set_chief", { agentId: assistant });
});
after(async () => {
  await d?.stop();
});

test("a project Mia made: a card in Auto; in Never ask no card, nobody added, and it is on the list of what was left", async () => {
  const p = (await ok(MIA, "projects.create", { type: "project", title: "Mias own" })).projectId as string;
  await ok(MIA, "projects.members.set", { projectId: p, principal: OLIVIA, role: "member" });
  const auto = await asks("auto", { projectId: p, principal: NOAH, role: "member" });
  const never = await asks("never", { projectId: p, principal: NOAH, role: "member" });
  const left = (await ok(MIA, "gate.left.list")).lines;
  assert.ok(auto.card, auto.said);
  assert.equal(never.card, null);
  assert.match(never.said, /never_ask/);
  assert.equal(left.length, 1);
  assert.equal(await roleOf(p, NOAH), undefined);
});

/** A project Olivia made: Mia has this role in it, and her Assistant is in it only when asked for. */
async function olivias(title: string, role: "lead" | "member", withAssistant: boolean): Promise<string> {
  const p = (await ok(OLIVIA, "projects.create", { type: "project", title })).projectId as string;
  if (withAssistant) {
    await ok(OLIVIA, "projects.members.set", { projectId: p, principal: MIA, role: "lead" });
    await ok(MIA, "projects.members.set", { projectId: p, principal: assistant, role: "member" });
  }
  await ok(OLIVIA, "projects.members.set", { projectId: p, principal: MIA, role });
  return p;
}
const act = async (card: Card | null, action: string): Promise<Reply> => {
  const r = await as(MIA, "tasks.act", { taskId: card?.taskId, action });
  await d.hooks?.pump?.();
  return r;
};

for (const inside of [true, false])
  test(`a project Mia leads and Olivia made, her Assistant ${inside ? "in it" : "not in it"}: a card, and her yes adds Noah`, async () => {
    const p = await olivias(`Leads ${inside}`, "lead", inside);
    const a = await asks("auto", { projectId: p, principal: NOAH, role: "member" });
    assert.ok(a.card, a.said);
    assert.equal(await roleOf(p, NOAH), undefined, "nothing before the yes");
    const text = JSON.stringify((await ok(MIA, "tasks.get", { taskId: a.card?.taskId })).task.blocks);
    assert.match(text, /Noah/);
    const yes = await act(a.card, "approve");
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    assert.equal(await roleOf(p, NOAH), "member");
  });

test("Mia no longer leads when she presses Allow: nobody is added, and the answer says why", async () => {
  const p = await olivias("Lost", "lead", true);
  const a = await asks("auto", { projectId: p, principal: NOAH, role: "member" });
  assert.ok(a.card, a.said);
  await ok(OLIVIA, "projects.members.set", { projectId: p, principal: MIA, role: "member" });
  const yes = await act(a.card, "approve");
  assert.equal(await roleOf(p, NOAH), undefined);
  assert.notEqual(yes.status, 200, "the yes does not go through");
  assert.match(yes.data.message, /^You can no longer change who is in this project, so nothing was done\. This question is closed\.$/);
});

test("in Never ask a project Mia leads goes on the list, like one she made", async () => {
  const p = await olivias("Leads never", "lead", true);
  const a = await asks("never", { projectId: p, principal: NOAH, role: "member" });
  assert.equal(a.card, null);
  assert.match(a.said, /never_ask/);
  assert.equal(await roleOf(p, NOAH), undefined);
});

test("no card for a member, for another agent of the lead, or for taking somebody out", async () => {
  const member = await olivias("Only member", "member", true);
  const low = await asks("auto", { projectId: member, principal: NOAH, role: "member" });
  assert.equal(low.card, null, "a member's Assistant");

  const p = await olivias("Leads more", "lead", true);
  const other = (await ok(MIA, "agents.create", { name: "Second", role: "Help.", sharing: "me" })).agent.agentId as string;
  await ok(MIA, "projects.members.set", { projectId: p, principal: other, role: "member" });
  const c = await chat(asMia, other, "auto" as never);
  const second = await turn(asMia, c, other, "projects_members_set", { idempotencyKey: "second", projectId: p, principal: NOAH, role: "member" });
  assert.equal(typeof second, "string", "another agent of Mia");

  await ok(MIA, "projects.members.set", { projectId: p, principal: NOAH, role: "member" });
  const c2 = await chat(asMia, assistant, "auto" as never);
  const out = await turn(asMia, c2, assistant, "projects_members_remove", { projectId: p, principal: NOAH });
  assert.equal(typeof out, "string", "taking somebody out");
  assert.equal(await roleOf(p, NOAH), "member");
});
