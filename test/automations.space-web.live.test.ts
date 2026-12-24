// A company Automation with a web request or an "ask first" post: a person makes it and shares it with the company, the question comes, Allow, it goes out. It gets sight of the company for that and no more.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, seededDir } from "./memory-live-kit.ts";

test("a company automation posts in an open channel and sends its web requests, and gets no more than that", { timeout: 200_000 }, async (t) => {
  const dir = seededDir();
  const seen: string[] = [];
  const d = await boot(dir, undefined, undefined, { now: () => Date.now(), seams: { drivers: { setDocumentNetwork: () => ({
    lookup: async () => ["93.184.216.34"], fetch: async () => { throw new Error("pinned"); },
    connect: async (r: { method: string; url: URL }) => { seen.push(`${r.method} ${r.url.href}`); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); } }) } } } as unknown as Parameters<typeof boot>[4]);
  t.after(async () => { await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  let n = 0;
  type Any = any;
  const ok = async (cap: string, input: object): Promise<Any> => {
    const r = await call(d, cap, { idempotencyKey: `w${++n}`, ...input });
    if (r.status === 200) return r.data;
    const again = await call(d, cap, input);
    assert.equal(again.status, 200, `${cap} ${JSON.stringify(again.data).slice(0, 300)}`);
    return again.data;
  };
  const until = async <T>(what: string, read: () => Promise<T | undefined>): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      await d.hooks?.pump?.();
      const v = await read();
      if (v !== undefined) return v;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error("never happened: " + what);
  };
  const grants = (serviceId: string): string[] => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(`${dir}/${f}`, { readOnly: true });
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'access_grants'").get())
          return (db.prepare("SELECT resourceType, level FROM access_grants WHERE subjectId = ?").all(serviceId) as { resourceType: string; level: string }[]).map((g) => `${g.resourceType} ${g.level}`);
      } finally { db.close(); }
    }
    throw new Error("no access tables");
  };
  await connect(d);
  const { channel } = await ok("channels.create", { name: "launch", visibility: "public", memberIds: ["usr_noah"], agentIds: [] });
  const threadId = channel.mainThreadId;
  const posted = async (): Promise<string[]> => (await call(d, "chat.messages.list", { threadId })).data.messages.map((m: Any) => m.body).filter(Boolean);
  const company = async (name: string, nodes: object[]): Promise<string> => {
    const automationId = (await ok("automations.create", { name, definition: { triggers: [{ key: "manual" }], nodes } })).automation.id;
    await ok("automations.promote", { automationId, confirm: true });
    await ok("automations.set_enabled", { automationId, enabled: true });
    return automationId;
  };
  const held = async (): Promise<Any[]> => (await call(d, "gate.holds.list", { states: ["held"] })).data.holds;
  const allow = async (what: string) => {
    const hold = await until(what, async () => (await held())[0]);
    assert.equal((await call(d, "tasks.act", { taskId: hold.task_id ?? hold.taskId, action: "approve", idempotencyKey: `a${++n}` })).status, 200);
  };
  const svc = (id: string) => `svc_${id.replace(/^aut_/, "")}`;

  const post = await company("posting", [{ id: "p", key: "post_message", input: { threadId, text: "Ship it" }, askBeforeSending: true }]);
  assert.deepEqual(grants(svc(post)).sort(), ["channel use", "space view"], "sight of the company, posting in its channel, and nothing else");
  await ok("automations.run", { automationId: post });
  await until("the question about the post", async () => (await held())[0]);
  assert.deepEqual(await posted(), [], "nothing is posted before the yes");
  await allow("the question about the post");
  await until("the message", async () => ((await posted()).includes("Ship it") ? true : undefined));

  const web = await company("calling", [
    { id: "g", key: "http_request", input: { method: "GET", url: "https://api.acme.test/read" } },
    { id: "s", key: "http_request", input: { method: "POST", url: "https://api.acme.test/send", text: "Hi" }, askBeforeSending: true },
  ]);
  assert.deepEqual(grants(svc(web)), ["space view"]);
  await ok("automations.run", { automationId: web });
  await until("the question about the web request", async () => (await held())[0]);
  assert.deepEqual(seen, ["GET https://api.acme.test/read"], "the read went, the send waits");
  await allow("the question about the web request");
  await until("the send", async () => (seen.includes("POST https://api.acme.test/send") ? true : undefined));

  const quiet = await company("quiet", [{ id: "f", key: "records.find", input: { type: "note_board" } }]);
  assert.deepEqual(grants(svc(quiet)), [], "an Automation with no such step gets nothing");

  // a plain post, in a step that names only the channel: no question, and no sight of the company
  const channelId = channel.id ?? channel.channelId;
  const plain = await company("plain", [{ id: "p", key: "post_message", input: { channelId, text: "Good morning" } }]);
  assert.deepEqual(grants(svc(plain)), ["channel use"]);
  const times = async (): Promise<number> => (await posted()).filter((b) => b === "Good morning").length;
  await ok("automations.run", { automationId: plain });
  await until("the plain post", async () => ((await times()) === 1 ? true : undefined));

  // off takes the channel away in the same moment, on brings it back and it works again, deleted takes it for good
  await ok("automations.set_enabled", { automationId: plain, enabled: false });
  await until("the channel is taken back", async () => (grants(svc(plain)).length === 0 ? true : undefined));
  await ok("automations.set_enabled", { automationId: plain, enabled: true });
  assert.deepEqual(grants(svc(plain)), ["channel use"]);
  await ok("automations.run", { automationId: plain });
  await until("the second plain post", async () => ((await times()) === 2 ? true : undefined));

  // the channel is closed later: the automation is not in it, so its next run fails and nothing is posted
  const failed = async (): Promise<number> => (await call(d, "runs.list", { scope: "subject", subject: { type: "automation", id: plain }, statuses: ["failed"] })).data.runs.length;
  assert.equal(await failed(), 0);
  await ok("channels.update", { channelId, visibility: "invite" });
  await ok("automations.run", { automationId: plain });
  await until("the run that may not post", async () => ((await failed()) === 1 ? true : undefined));
  assert.equal(await times(), 2);
  await ok("automations.delete", { automationId: plain });
  await until("the channel is taken back after a delete", async () => (grants(svc(plain)).length === 0 ? true : undefined));

  // a closed channel is said at Turn on, not found out at every run
  const closed = (await ok("channels.create", { name: "board", visibility: "invite", memberIds: [], agentIds: [] })).channel;
  const automationId = (await ok("automations.create", { name: "secret", definition: { triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId: closed.mainThreadId, text: "Hi" } }] } })).automation.id;
  await ok("automations.promote", { automationId, confirm: true });
  const no = await call(d, "automations.set_enabled", { automationId, enabled: true, idempotencyKey: `c${++n}` });
  assert.notEqual(no.status, 200);
  assert.match(JSON.stringify(no.data), /only in an open channel/);
  assert.deepEqual(grants(svc(automationId)), []);
});
