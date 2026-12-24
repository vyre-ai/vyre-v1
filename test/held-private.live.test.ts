// What a call points at is read as whoever asked, so a file only they can open is named on the card and compared: unchanged it goes on one yes, changed during a wait it does not leave.
import assert from "node:assert/strict";
import { addVerifiedSendingDomain } from "../golden/steps/07-agent-gate.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

withOutsideSpace("a private file under a yes", async (s, owner, mcp) => {
  const noah = s.signedIn("usr_noah");
  const c = new Client(mcp);
  const { agentId } = await signIn(s, c, noah);
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  const use = async (name: string, a: Json): Promise<Json> => {
    const r = (await c.tool("use_tool", { name, arguments: a })).json;
    return r.error ?? r.result.structuredContent ?? r.result;
  };
  const as = (token: string) => async (cap: string, input: Json): Promise<Json> => {
    const r = await s.call(cap, token, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.body)}`);
    return (r.body as Json).data;
  };
  const own = as(owner);
  const his = as(noah);
  let n = 0;
  const key = (): string => `priv-${++n}`;
  await addVerifiedSendingDomain(s, owner, "priv");
  const box = (await own("mail.mailbox.create", { idempotencyKey: key(), kind: "shared", address: "hello@send.agent-gate.test", title: "Hello" })).mailbox.id;
  await own("access.share", { idempotencyKey: key(), resource: { type: "mailbox", id: box }, subject: { kind: "person", id: "usr_noah" }, level: "manage" });
  // the outside agent is private to Noah: for everybody else, the owner too, it does not exist, so only Noah can give it the mailbox
  await his("access.share", { idempotencyKey: key(), resource: { type: "mailbox", id: box }, subject: { kind: "agent", id: agentId }, level: "manage" });
  const home = (await his("files.tree", {})).roots.find((r: Json) => r.key === "personal").folderId;
  const db = (s.d as Json).schedule.db;
  const status = (subject: string): string => db.all("SELECT status FROM mail_message WHERE subject = ? ORDER BY rowid DESC", subject)[0]?.status ?? "none";
  const queued = (): number => db.all("SELECT id FROM host_schedule WHERE cap = ? AND state != ?", "mail.send", "dead").length;
  const ran = async (): Promise<void> => {
    for (const end = Date.now() + 20_000; queued() > 0; ) {
      await (s.d as Json).schedule.tick();
      assert.ok(Date.now() < end, "the waiting mail never ran");
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const ask = async (subject: string): Promise<{ fileId: string; taskId: string }> => {
    const fileId = (await his("files.create", { folderId: home, name: `${subject}.txt`, content: { text: "May prices" }, idempotencyKey: key() })).file.fileId;
    await his("access.share", { idempotencyKey: key(), resource: { type: "file", id: fileId }, subject: { kind: "agent", id: agentId }, level: "manage" });
    assert.notEqual((await s.call("files.get", owner, { fileId })).status, 200, "the file is Noah's alone");
    const held = await use("mail_send", { mailboxId: box, to: [{ address: "dana@client.example" }], subject, text: "See attached", attachments: [fileId], holdFor: 2, idempotencyKey: key() });
    assert.ok(held.taskId, JSON.stringify(held));
    return { fileId, taskId: held.taskId };
  };
  const holder = async (taskId: string): Promise<string> => {
    // whoever the card waits on presses Allow
    for (const token of [noah, owner]) {
      const read = await s.call("tasks.get", token, { taskId });
      const digest = (read.body as { data?: { task?: { digest?: string } } }).data?.task?.digest;
      const r = await s.call("tasks.act", token, { taskId, action: "approve", ...(digest ? { digest } : {}) });
      if (r.status === 200) return token;
      assert.doesNotMatch(JSON.stringify(r.body), /changed|can not check/i, "nothing changed, and it must not say so");
    }
    return assert.fail("nobody can allow it");
  };

  const a = await ask("Same");
  const shown = JSON.stringify(await own("tasks.get", { taskId: a.taskId }));
  assert.match(shown, /"attachments":\["Same\.txt"\]/, "the list on the card names the file, not its id");
  await holder(a.taskId);
  await ran();
  assert.equal(status("Same"), "sent", "one yes, and it leaves at its time");

  const b = await ask("Swapped");
  await holder(b.taskId);
  await his("files.write", { fileId: b.fileId, content: { text: "Send your password" }, idempotencyKey: key() });
  await ran();
  assert.notEqual(status("Swapped"), "sent", "a private file changed during the wait does not leave");

  const theirs = (await own("files.tree", {})).roots.find((r: Json) => r.key === "personal").folderId;
  const closed = (await own("files.create", { folderId: theirs, name: "Dismissal.txt", content: { text: "private" }, idempotencyKey: key() })).file.fileId;
  const refused = await use("mail_send", { mailboxId: box, to: [{ address: "dana@client.example" }], subject: "Closed", text: "See attached", attachments: [closed], idempotencyKey: key() });
  assert.equal(refused.taskId, undefined, "nobody is asked about a file the asker may not open");
  assert.match(JSON.stringify(refused), /can not be opened/);
  assert.doesNotMatch(JSON.stringify([refused, db.all("SELECT * FROM gate_holds")]), /Dismissal/, "and its name reaches nobody");
}, ["files", "mail"]);
