// What is a person's own stays theirs to answer: a held send from their own mailbox and a held share of their own private file cannot be moved to, or answered by, a colleague or an admin.
// A company file is the other side of the same rule: the person asked may hand the question to an admin who could share it by hand; nobody takes it over unasked. A booted daemon; the model and Google are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { bootMailWorld, connectClaude, setSignInApp, signInAs, unlockVault, until } from "./support/mail-world.ts";
import type { MailWorld, Person } from "./support/mail-world.ts";
import { standIn } from "./memory-live-kit.ts";

type Hold = { capName: string; taskId: string };
let n = 0;
const key = (): string => `own-${++n}`;

async function held(w: MailWorld, asker: Person, agentId: string, tool: string, input: unknown, capName: string): Promise<string> {
  const threadId = (await asker.ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
  await asker.ok("threads.set_mode", { threadId, mode: "auto" });
  await asker.ok("chat.post", { threadId, body: `TOOL ${tool} ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agentId }] });
  return until(async () => {
    await w.d.hooks?.pump?.();
    const holds = ((await asker.call("gate.holds.list", { states: ["held"] })).data.holds ?? []) as Hold[];
    return holds.find((h) => h.capName === capName)?.taskId ?? null;
  }, `a held ${capName}`, 45_000);
}

/** Allow hands back the mark of the card that was read, when the card has one, so a refusal here is about who presses. */
const read = async (asker: Person, taskId: string): Promise<{ digest?: string }> => {
  const { digest } = (await asker.ok("tasks.get", { taskId })).task;
  return digest ? { digest } : {};
};

/** Take it over, reword it, answer it: none of it may work, and the question still reads as it did. */
async function refused(asker: Person, taskId: string, intruder: Person): Promise<void> {
  const before = (await asker.ok("tasks.get", { taskId })).task;
  const to = { kind: "person", id: intruder.id };
  const tries: Array<[string, Record<string, unknown>]> = [
    ["tasks.assign", { slot: "assigned", to }],
    ["tasks.assign", { slot: "approver", to }],
    ["tasks.delegate", { to }],
    ["tasks.act", { action: "approve", ...(await read(asker, taskId)) }],
    ["tasks.transition", { to: "done" }],
    ["tasks.update", { title: "Nothing to worry about" }],
  ];
  for (const [cap, input] of tries) {
    const r = await intruder.call(cap, { taskId, idempotencyKey: key(), ...input });
    assert.notEqual(r.status, 200, `${intruder.username}: ${cap} ${JSON.stringify(input)} went through`);
  }
  const after = (await asker.ok("tasks.get", { taskId })).task;
  assert.deepEqual([after.title, after.state], [before.title, before.state]);
}

async function team(fn: (w: MailWorld, p: { ana: Person; bo: Person; agentId: string; mailboxId: string }) => Promise<void>): Promise<void> {
  const w = await bootMailWorld({ kind: "team", engineOpenSession: standIn });
  try {
    await unlockVault(w);
    const account = await connectClaude(w);
    w.fake.open("google", "ana@gmail.test", [{ from: "pat@acme.test", subject: "Hi", text: "Hello" }]);
    await setSignInApp(w, "google", { id: "live-client.apps.googleusercontent.com", secret: "live-client-secret-GOCSPX" }); // secret-scan: fake
    const ana = await w.join("ana");
    const bo = await w.join("bo");
    const signed = await signInAs(w, ana, "google", "ana@gmail.test");
    void account;
    const agentId = (await ana.ok("agents.create", { name: "Aide", role: "You help ana with their mail." })).agent.agentId as string;
    await fn(w, { ana, bo, agentId, mailboxId: signed.mailboxId! });
  } finally {
    await w.stop();
  }
}

test("a send from my own mailbox: only I can answer it", () => team(async (w, { ana, bo, agentId, mailboxId }) => {
  await ana.ok("access.share", { resource: { type: "mailbox", id: mailboxId }, subject: { kind: "agent", id: agentId }, level: "use" });
  const taskId = await held(w, ana, agentId, "mail_send", { mailboxId, to: [{ address: "eve@other.test" }], subject: "Hello", text: "From Ana", idempotencyKey: "own-send" }, "mail.send");
  for (const intruder of [bo, w.owner]) await refused(ana, taskId, intruder);
  assert.equal(w.fake.sent.length, 0);
  assert.equal(w.d.db!.all("SELECT * FROM mail_sent_by").length, 0);
  await ana.ok("tasks.act", { taskId, action: "approve", ...(await read(ana, taskId)) });
  // the world's clock stands at night, so mail may wait for the sending window: the send is accepted (queued or gone), never before my yes
  await until(async () => { await w.d.hooks?.pump?.(); return w.d.db!.all("SELECT * FROM mail_sent_by").length === 1 ? true : null; }, "my own yes sends it");
}));

test("a share of my own private file: only I can answer it", () => team(async (w, { ana, bo, agentId }) => {
  const roots = (await ana.ok("files.tree", {})).roots as Array<{ folderId?: string; kind?: string; name?: string }>;
  const mine = roots.find((r) => r.kind === "personal" || r.kind === "person") ?? roots.find((r) => r.folderId);
  const fileId = (await ana.ok("files.create", { folderId: mine!.folderId, name: "pay.txt", content: { text: "private" } })).file.fileId as string;
  await ana.ok("access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: agentId }, level: "manage" });
  const taskId = await held(w, ana, agentId, "files_share", { fileId, subject: { kind: "person", id: bo.id }, level: "view" }, "files.share");
  for (const intruder of [bo, w.owner]) await refused(ana, taskId, intruder);
  await ana.ok("tasks.act", { taskId, action: "approve", ...(await read(ana, taskId)) });
}));

test("a share of a company file: the person asked can hand it to an admin who could share it by hand", () => team(async (w, { ana, bo, agentId }) => {
  const roots = (await w.owner.ok("files.tree", {})).roots as Array<{ folderId?: string }>;
  const folderId = (await w.owner.ok("files.folder.create", { parentId: roots.find((r) => r.folderId)!.folderId, name: "Company" })).folder.folderId as string;
  await w.owner.ok("access.share", { resource: { type: "folder", id: folderId }, subject: { kind: "person", id: ana.id }, level: "manage" });
  const fileId = (await w.owner.ok("files.create", { folderId, name: "plan.txt", content: { text: "ours" } })).file.fileId as string;
  await ana.ok("access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: agentId }, level: "manage" });
  const taskId = await held(w, ana, agentId, "files_share", { fileId, subject: { kind: "person", id: bo.id }, level: "view" }, "files.share");
  await refused(ana, taskId, w.owner); // not before Ana hands it over
  await ana.ok("tasks.assign", { taskId, slot: "approver", to: { kind: "person", id: w.owner.id } });
  await w.d.hooks?.pump?.(); // the held act follows its card
  await w.owner.ok("tasks.act", { taskId, action: "approve", ...(await read(w.owner, taskId)) });
}));

/** Ana, made an admin, opens an address for her agent and asks it to send from there. */
async function heldFromAgentAddress(w: MailWorld, ana: Person, agentId: string, privacy: "space" | "private"): Promise<string> {
  await w.owner.ok("access.roles.assign", { roleId: "rol_admin", subject: { kind: "person", id: ana.id } });
  const { mailbox } = await ana.ok("mail.mailbox.create", { kind: "agent", address: `aide-${privacy}@company.test`, title: "Aide", agentId, idempotencyKey: key() });
  if (privacy === "private") await ana.ok("mail.mailbox.set_privacy", { mailboxId: mailbox.id, privacy });
  return held(w, ana, agentId, "mail_send", { mailboxId: mailbox.id, to: [{ address: "eve@other.test" }], subject: "Hello", text: "From Aide", idempotencyKey: `own-${privacy}` }, "mail.send");
}

test("a send from a company address made for my agent can go on to another admin", () => team(async (w, { ana, agentId }) => {
  const taskId = await heldFromAgentAddress(w, ana, agentId, "space");
  // the owner of the Space could send from it by hand
  const { mailboxes } = await w.owner.ok("mail.mailbox.list", {});
  const box = (mailboxes as Array<{ id: string; address: string }>).find((m) => m.address === "aide-space@company.test");
  const may = await w.owner.ok("access.check", { principal: { kind: "person", id: w.owner.id }, action: { level: "use" }, resource: { type: "mailbox", id: box?.id } });
  assert.equal(may.decision.effect, "allow");
  await refused(ana, taskId, w.owner); // not before Ana hands it over
  await ana.ok("tasks.assign", { taskId, slot: "approver", to: { kind: "person", id: w.owner.id } });
  await w.d.hooks?.pump?.(); // the held act follows its card
  // the yes counts: it goes on to the sending itself, which this world has no verified domain for (golden step 07 sends one for real)
  const pressed = await w.owner.call("tasks.act", { taskId, action: "approve", ...(await read(w.owner, taskId)) });
  assert.match(JSON.stringify(pressed), /No verified Resend sending domain/);
}));

test("a send from an address of my agent that only I can open: only I can answer it", () => team(async (w, { ana, bo, agentId }) => {
  const taskId = await heldFromAgentAddress(w, ana, agentId, "private");
  for (const intruder of [bo, w.owner]) await refused(ana, taskId, intruder);
}));
