import assert from "node:assert/strict";
import test from "node:test";
import { bootMailWorld, connectClaude, makeAgent, unlockVault } from "./support/mail-world.ts";
import { standIn } from "./memory-live-kit.ts";
import { addVerifiedSendingDomain } from "../golden/steps/07-agent-gate.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

// Vyre never asks somebody a question they can not answer: an agent wants to share a key, and the yes has to work or nobody is asked.
test("sharing a key: a key the member manages is asked and their yes works; their private key and a key they may only use is refused before anybody is asked", { timeout: 400_000 }, async () => {
  const w = await bootMailWorld({ kind: "team", engineOpenSession: standIn });
  try {
    await unlockVault(w);
    const account = await connectClaude(w);
    const ana = await w.join("ana"), bo = await w.join("bo");
    const key = async (who: Awaited<ReturnType<typeof w.join>>, name: string, scope: string) => {
      const f = await who.ok("vault.folders.create", { name: name + " folder", scope, idempotencyKey: "f" + name });
      return (await who.ok("vault.item.put", { idempotencyKey: "i" + name, folderId: f.folder.id, name, kind: "other", fields: [{ key: "k", value: "v", secret: true }] })).item.id as string;
    };
    const shared = await key(w.owner, "Shop_Key", "shared");
    const priv = await key(ana, "Ana_Own", "mine");
    const own = await key(w.owner, "Ana_Team", "shared");
    await w.owner.ok("access.share", { resource: { type: "vault_item", id: own }, subject: { kind: "person", id: ana.id }, level: "manage", idempotencyKey: "ana-manages" });
    const agent = await makeAgent(ana, "Ana helper", account, w.owner);
    const pumpFor = async (f: () => Promise<boolean>) => {
      for (let i = 0; i < 100; i++) {
        await w.d.hooks?.pump?.();
        if (await f()) return;
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const ask = async (item: string, n: number, cap = "access.share", input?: Record<string, unknown>) => {
      const threadId = (await ana.ok("chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
      await ana.call("threads.set_mode", { threadId, mode: "ask" });
      const args = input ?? { resource: { type: "vault_item", id: item }, subject: { kind: "person", id: bo.id }, level: "use" };
      const line = `TOOL ${cap.replaceAll(".", "_")} ${JSON.stringify({ ...args, idempotencyKey: `s${n}` })}`;
      await ana.ok("chat.post", { threadId, body: line, mentions: [{ kind: "agent", id: agent }] });
      const holds = () => w.d.db.all("SELECT * FROM gate_holds WHERE thread_id = ?", threadId);
      const said = async () => ((await ana.call("chat.messages.list", { threadId })).data.messages ?? []).some((m: { author?: { kind?: string }; body?: unknown }) => m.author?.kind === "agent" && m.body);
      await pumpFor(async () => holds().some((h) => h.task_id) || (await said()));
      return Object.assign(holds, { threadId });
    };

    // a key in Mine is private and can not be shared, so no yes could do it: nothing is asked, the agent is told why, and no card names it
    const hidden = await ask(priv, 4);
    assert.equal(hidden().length, 0, "nothing is asked about a private key");
    assert.match(JSON.stringify((await ana.call("chat.messages.list", { threadId: hidden.threadId })).data), /is private/);
    assert.doesNotMatch(JSON.stringify((await w.owner.call("gate.holds.list", { states: ["held"] })).data), /Ana_Own/, "the owner does not read its name");

    const mine = await ask(own, 1);
    assert.equal(mine().length, 1, "a key they manage is asked about");
    const seen = JSON.stringify([(await w.owner.call("gate.holds.list", { states: ["held"] })).data, (await w.owner.call("tasks.get", { taskId: mine()[0].task_id })).data]);
    assert.doesNotMatch(seen, /Ana_Own/, "the owner does not read the private name");
    const yes = await ana.call("tasks.act", { taskId: mine()[0].task_id, action: "approve" });
    assert.equal(yes.status, 200, JSON.stringify(yes.error));
    await pumpFor(async () => mine()[0].state === "approved");
    assert.equal(mine()[0].state, "approved");
    const shares = JSON.stringify((await ana.call("access.shares_of", { resource: { type: "vault_item", id: own } })).data);
    assert.ok(shares.includes(bo.id), "bo has the key now: " + shares);

    // the right goes while the question is open: the yes says why, and the question closes instead of staying for ever
    const grant = (await w.owner.ok("access.share", { resource: { type: "vault_item", id: shared }, subject: { kind: "person", id: ana.id }, level: "manage", idempotencyKey: "toana" })).grant.id;
    const open = await ask(shared, 3);
    assert.equal(open().length, 1, "asked while they may share it");
    await w.owner.ok("access.unshare", { grantId: grant, idempotencyKey: "back" });
    const late = await ana.call("tasks.act", { taskId: open()[0].task_id, action: "approve" });
    assert.equal(late.status, 403, JSON.stringify(late.error ?? late.data));
    assert.match(late.error.message, /This question is closed\./);
    assert.notEqual(open()[0].state, "held");
    const after = (await ana.call("tasks.get", { taskId: open()[0].task_id })).data.task.state;
    assert.notEqual(after, "awaiting_approval", after);

    const theirs = await ask(shared, 2);
    assert.equal(theirs().length, 0, "nothing is asked about a key they may only use");

    // whatever sharing by hand refuses is refused before the question: nothing is asked that a yes could not do
    const toBo = { kind: "person", id: bo.id };
    const ownKey = { type: "vault_item", id: own };
    const borrowed = (await w.owner.ok("access.share", { resource: { type: "vault_item", id: shared }, subject: toBo, level: "use", idempotencyKey: "bo-has" })).grant.id;
    let n = 10;
    const never: [string, string, Record<string, unknown>][] = [
      ["a person who is not there", "access.share", { resource: ownKey, subject: { kind: "person", id: "usr_nope" }, level: "use" }],
      ["a right keys do not have", "access.share", { resource: ownKey, subject: toBo, level: "use", export: true }],
      ["with everyone", "access.share", { resource: ownKey, subject: { kind: "group", id: "grp_everyone" }, level: "use" }],
      ["a private key", "access.share", { resource: { type: "vault_item", id: priv }, subject: toBo, level: "use" }],
      ["a private key, the Vault way", "vault.share", { resource: { type: "vault_item", id: priv }, subject: toBo, level: "use" }],
      ["a borrowed key, the Vault way", "vault.share", { resource: { type: "vault_item", id: shared }, subject: toBo, level: "use" }],
      ["taking someone off a borrowed key", "access.unshare", { grantId: borrowed }],
      ["taking someone off a borrowed key, the Vault way", "vault.unshare", { resource: { type: "vault_item", id: shared }, subject: toBo }],
    ];
    for (const [why, cap, input] of never) assert.equal((await ask(own, ++n, cap, input))().length, 0, "nothing is asked: " + why);

    // a key they manage, the Vault way, with someone access itself would refuse: not asked either
    await w.owner.ok("access.share", { resource: { type: "vault_item", id: shared }, subject: { kind: "person", id: ana.id }, level: "manage", idempotencyKey: "toana3" });
    for (const [why, subject] of [["everyone", { kind: "group", id: "grp_everyone" }], ["nobody there", { kind: "person", id: "usr_nope" }]] as const)
      assert.equal((await ask(own, ++n, "vault.share", { resource: { type: "vault_item", id: shared }, subject, level: "use" }))().length, 0, "nothing is asked: " + why);
    const managed = (await ask(own, ++n, "vault.share", { resource: { type: "vault_item", id: shared }, subject: toBo, level: "use" }))();
    assert.equal(managed.length, 1, "their yes is enough here, so they are asked");

    // taking a key away the Vault way checks who it is taken from: a folder they may only use, with someone else's access on it
    const folder = (await w.owner.ok("vault.folders.create", { name: "Team keys", scope: "shared", idempotencyKey: "team-keys" })).folder.id;
    for (const [who, i] of [[ana.id, "a"], [bo.id, "b"]] as const)
      await w.owner.ok("access.share", { resource: { type: "vault_folder", id: folder }, subject: { kind: "person", id: who }, level: "use", idempotencyKey: "folder-" + i });
    assert.equal((await ask(own, ++n, "vault.unshare", { resource: { type: "vault_folder", id: folder }, subject: toBo }))().length, 0, "nothing is asked: taking Bo off a folder they may only use");

    // their own action would need somebody else's yes too, so their yes alone is not enough: not asked in the agent's place
    await w.owner.ok("access.share", { resource: { type: "vault_item", id: shared }, subject: { kind: "person", id: ana.id }, level: "manage", idempotencyKey: "toana2" });
    await w.owner.ok("gate.rules.set", { act: "access", scope: "space", mode: "hold", approvers: "owner", idempotencyKey: "owner-rule" });
    const viaVault = (await ask(shared, 40, "vault.share", { resource: { type: "vault_item", id: shared }, subject: toBo, level: "use" }))();
    assert.equal(viaVault.length, 0, "the Vault way does not get around the owner's rule: " + JSON.stringify(viaVault));
    const normal = (await ask(shared, 41))();
    assert.equal(normal.length, 1);
    assert.match(String(normal[0].approver), /rol_owner/, "shared the normal way, the owner is asked");

    // the owner's own agent: the yes the rule wants is their own, so they are asked, the Vault way too
    const mineToo = await makeAgent(w.owner, "Owner helper", account);
    const started = (await w.owner.ok("chat.start", { kind: "chat", agentIds: [mineToo] })).thread.threadId;
    await w.owner.call("threads.set_mode", { threadId: started, mode: "ask" });
    await w.owner.ok("chat.post", { threadId: started, body: `TOOL vault_share ${JSON.stringify({ resource: { type: "vault_item", id: shared }, subject: toBo, level: "use", idempotencyKey: "own-helper" })}`, mentions: [{ kind: "agent", id: mineToo }] });
    const owners = () => w.d.db.all("SELECT * FROM gate_holds WHERE thread_id = ?", started);
    await pumpFor(async () => owners().length > 0);
    assert.equal(owners().length, 1, "the owner is not blocked by their own rule");
  } finally {
    await w.stop();
  }
});

// The real tasks module, not a stand-in: the leaving time of a queued mail must be written on the card's task.
withOutsideSpace("queued mail says when it leaves", async (s, owner, mcp) => {
  const c = new Client(mcp);
  const { agentId } = await signIn(s, c, owner, { setup: true });
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  type Data = { mailbox?: { id: string }; task?: { digest?: string; workingNotes: Record<string, unknown> } };
  const own = async (cap: string, input: unknown): Promise<Data> => {
    const r = await s.call(cap, owner, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.body)}`);
    return (r.body as { data: Data }).data;
  };
  await addVerifiedSendingDomain(s, owner, "leaves");
  const box = (await own("mail.mailbox.create", { idempotencyKey: "box", kind: "shared", address: "hello@send.agent-gate.test", title: "Hello" })).mailbox?.id;
  await own("access.share", { idempotencyKey: "share", resource: { type: "mailbox", id: box }, subject: { kind: "agent", id: agentId }, level: "manage" });
  const r = (await c.tool("use_tool", { name: "mail_send", arguments: { mailboxId: box, to: [{ address: "dana@client.example" }], subject: "Later", text: "See you", holdFor: 30, idempotencyKey: "later" } })).json;
  const held = (r.error ?? r.result.structuredContent ?? r.result) as { taskId?: string };
  assert.ok(held.taskId, "an agent's mail waits for a yes: " + JSON.stringify(held));
  const digest = (await own("tasks.get", { taskId: held.taskId })).task?.digest; // the yes names the card that was read
  await own("tasks.act", { taskId: held.taskId, action: "approve", digest });
  const notes = (await own("tasks.get", { taskId: held.taskId })).task?.workingNotes;
  assert.match(String(notes?.["gate.leaves_at"]), /^\d+$/, JSON.stringify(notes));
}, ["files", "mail", "sites"]);
