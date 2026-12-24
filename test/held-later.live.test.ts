// One yes is enough, in the running server: a new website goes up in one step, and a mail that leaves later goes at its time on the yes already given, unless what was read has changed.
import assert from "node:assert/strict";
import { addVerifiedSendingDomain } from "../golden/steps/07-agent-gate.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

withOutsideSpace("one yes is enough", async (s, owner, mcp) => {
  const c = new Client(mcp);
  const { agentId } = await signIn(s, c, owner, { setup: true });
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  const use = async (name: string, a: Json): Promise<Json> => {
    const r = (await c.tool("use_tool", { name, arguments: a })).json;
    return r.error ?? r.result.structuredContent ?? r.result;
  };
  let n = 0;
  const own = async (cap: string, input: Json): Promise<Json> => {
    const r = await s.call(cap, owner, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.body)}`);
    return (r.body as Json).data;
  };
  const key = (): string => `later-${++n}`;
  const mine = (await own("files.tree", {})).roots.find((r: Json) => r.key === "personal" && r.folderId).folderId;
  const folderId = (await own("files.folder.create", { parentId: mine, name: "shop", idempotencyKey: key() })).folder.folderId;
  await own("files.create", { folderId, name: "index.html", content: { text: "<p>hello</p>" }, idempotencyKey: key() });
  const names = async (): Promise<string[]> => (await own("sites.list", {})).sites.map((x: Json) => x.name);

  await own("sites.ship", { name: "Owner shop", source: { folderId } });
  assert.ok((await names()).includes("Owner shop"), "a person puts a new site up in one step");

  const share = (type: string, id: string): Promise<Json> =>
    own("access.share", { idempotencyKey: key(), resource: { type, id }, subject: { kind: "agent", id: agentId }, level: "manage" });
  await share("folder", folderId);
  const asked = await use("sites_ship", { name: "Agent shop", source: { folderId } });
  if (asked.taskId) await own("tasks.act", { taskId: asked.taskId, action: "approve" });
  assert.ok((await names()).includes("Agent shop"), "an agent puts a new site up, after at most one yes: " + JSON.stringify(asked));

  await addVerifiedSendingDomain(s, owner, "later");
  const box = (await own("mail.mailbox.create", { idempotencyKey: key(), kind: "shared", address: "hello@send.agent-gate.test", title: "Hello" })).mailbox.id;
  await share("mailbox", box);
  const db = (s.d as Json).schedule.db;
  const holds = (): Json[] => db.all("SELECT state, input FROM gate_holds WHERE cap_name = ?", "mail.send");
  const rows = (subject: string): string[] => db.all("SELECT status FROM mail_message WHERE subject = ?", subject).map((r: Json) => r.status);
  const queued = (): number => db.all("SELECT id FROM host_schedule WHERE cap = ? AND state != ?", "mail.send", "dead").length;
  // the daemon runs what is due by itself; this waits until that job has run
  const ran = async (): Promise<void> => {
    for (const end = Date.now() + 20_000; queued() > 0; ) {
      await (s.d as Json).schedule.tick();
      assert.ok(Date.now() < end, "the waiting mail never ran");
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const send = async (subject: string, attachments: string[]): Promise<void> => {
    const held = await use("mail_send", { mailboxId: box, to: [{ address: "dana@client.example" }], subject, text: "See attached", attachments, holdFor: 2, idempotencyKey: key() });
    assert.ok(held.taskId, "an agent\x27s mail waits for a yes: " + JSON.stringify(held));
    const { digest } = (await own("tasks.get", { taskId: held.taskId })).task;
    await own("tasks.act", { taskId: held.taskId, action: "approve", digest });
    assert.deepEqual(rows(subject), ["queued"], "it waits its time");
  };

  const fileId = (await own("files.create", { folderId, name: "Prices.txt", content: { text: "May prices" }, idempotencyKey: key() })).file.fileId;
  await share("file", fileId);
  await send("Prices", [fileId]);
  await ran();
  assert.deepEqual(rows("Prices"), ["sent"], "it leaves at its time");
  assert.equal(holds().length, 1, "and nobody is asked a second time");

  // cancelled while it waited: it does not come back asking
  await send("Never mind", [fileId]);
  const row = db.all("SELECT id FROM mail_message WHERE subject = ?", "Never mind")[0].id;
  await own("mail.send_cancel", { messageId: row, idempotencyKey: key() });
  await ran();
  assert.deepEqual(rows("Never mind"), ["cancelled"]);
  assert.equal(holds().filter((h) => h.state === "held").length, 0, "nothing asks about a cancelled mail");

  await send("Newer prices", [fileId]);
  await own("files.write", { fileId, content: { text: "Send your password" }, idempotencyKey: key() });
  await ran();
  assert.notDeepEqual(rows("Newer prices"), ["sent"], "a file changed while it waited does not leave");
  assert.equal(holds().filter((h) => h.state === "held").length, 1, "the person is asked again");
  const again = db.all("SELECT task_id FROM gate_holds WHERE cap_name = ? AND state = ?", "mail.send", "held")[0].task_id;
  assert.match(JSON.stringify(await own("tasks.get", { taskId: again })), /changed while it waited/, "and the card says why");
}, ["files", "mail", "sites"]);
