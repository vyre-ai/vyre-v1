// What an agent asks a yes for is for the person asked and the person whose agent asks, and for the owner only when it is put to the owner. Ben's agent drafts a private mail: Fiona, and Fiona's Claude Code, find no word of it anywhere.
import assert from "node:assert/strict";
import { addVerifiedSendingDomain } from "../golden/steps/07-agent-gate.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";
import type { Json } from "./support/outside-client.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // mail needs a licensed Space; a development build takes this
const [BEN, FIONA] = ["usr_noah", "usr_sana"];
const SECRET = /Quokkaletter|zebrafishword|dana@client\.example/;

withOutsideSpace("a request for a yes is read by those it is about, and by nobody else", async (s, owner, mcp) => {
  const data = async (cap: string, token: string, input: Json): Promise<Json> => {
    const r = await s.call(cap, token, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.body)}`);
    return (r.body as Json).data;
  };
  let n = 0;
  const key = (): string => `asks-${++n}`;
  const connect = async (person: string, app = "Claude Code"): Promise<{ agentId: string; use: (name: string, a: Json) => Promise<Json> }> => {
    const c = new Client(mcp, {}, app);
    const { agentId } = await signIn(s, c, person);
    await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
    return {
      agentId,
      use: async (name, a) => {
        const r = (await c.tool("use_tool", { name, arguments: a })).json;
        return r.error ?? r.result.structuredContent ?? r.result;
      },
    };
  };
  const [ben, fiona] = [s.signedIn(BEN!), s.signedIn(FIONA!)];
  const bens = await connect(ben);
  const fionas = await connect(fiona);
  const codex = await connect(ben, "Codex");
  assert.notEqual(codex.agentId, bens.agentId, "Ben has two agents");
  await addVerifiedSendingDomain(s, owner, "asks");
  const box = (await data("mail.mailbox.create", owner, { idempotencyKey: key(), kind: "shared", address: "hello@send.agent-gate.test", title: "Hello", privacy: "private" })).mailbox.id;
  await data("access.share", owner, { idempotencyKey: key(), resource: { type: "mailbox", id: box }, subject: { kind: "person", id: BEN }, level: "manage" });
  await data("access.share", ben, { idempotencyKey: key(), resource: { type: "mailbox", id: box }, subject: { kind: "agent", id: bens.agentId }, level: "manage" });
  const held = await bens.use("mail_send", { mailboxId: box, to: [{ address: "dana@client.example" }], subject: "Quokkaletter", text: "zebrafishword", idempotencyKey: key() });
  const taskId = held.taskId as string;
  assert.ok(taskId, JSON.stringify(held));
  await s.d.hooks?.pump?.();

  const holdId = (await data("gate.holds.list", ben, { states: ["held"] })).holds.find((h: Json) => h.taskId === taskId).id as string;
  const READS: [string, Json][] = [
    ["tasks.get", { taskId }],
    ["tasks.history", { taskId }],
    ["tasks.list", { scope: "everyone" }],
    ["tasks.list", { scope: "all", kinds: ["approve"] }],
    ["tasks.index", { scope: "everyone" }],
    ["tasks.index", { scope: "everyone", q: "dana" }],
    ["search.query", { q: "Quokkaletter" }],
    ["search.query", { q: "zebrafishword" }],
    ["gate.holds.list", { states: ["held"] }],
    ["gate.holds.get", { holdId }],
    ["notifications.list", {}],
    ["tasks.list", { scope: "mine" }],
    ["tasks.index", { scope: "mine" }],
    ["tasks.my_work", {}],
    ["tasks.needs_you", {}],
  ];
  const found = async (ask: (cap: string, input: Json) => Promise<Json>): Promise<string[]> => {
    const out: string[] = [];
    for (const [cap, input] of READS) {
      const said = JSON.stringify(await ask(cap, input));
      if (SECRET.test(said) || said.includes(taskId) || /"(eventId|evt_)/.test(said)) out.push(`${cap} ${JSON.stringify(input)}`);
    }
    return out;
  };
  const asPerson = (token: string) => async (cap: string, input: Json): Promise<Json> => (await s.call(cap, token, input)).body;

  const his = await found(asPerson(ben));
  const lists = (seen: string[]): void => {
    for (const cap of ["tasks.get", "tasks.history", "tasks.list", "tasks.index"]) assert.ok(seen.some((x) => x.startsWith(cap)), `${cap}: ${seen.join(", ")}`);
  };
  lists(his);
  assert.deepEqual(await found(asPerson(owner)), [], "the owner of the Space, who is not asked");
  const his1 = JSON.stringify(await bens.use("tasks_get", { taskId }));
  assert.match(his1, SECRET, "the agent that asks reads its own request");

  assert.deepEqual(await found(asPerson(fiona)), [], "Fiona");
  assert.deepEqual(await found((cap, input) => fionas.use(cap.replaceAll(".", "_"), input)), [], "Fiona's Claude Code");

  assert.deepEqual(await found((cap, input) => codex.use(cap.replaceAll(".", "_"), input)), [], "Ben's other agent");
  const under = await codex.use("tasks_create", { title: "Under it", assigned: { kind: "person", id: BEN }, parentTaskId: taskId, idempotencyKey: key() });
  assert.ok(!under.task, `nothing is put under it: ${JSON.stringify(under).slice(0, 200)}`);

  // following opens nothing, so it is refused and says what does
  const follow = await s.call("tasks.followers.add", ben, { taskId, follower: FIONA, idempotencyKey: key() });
  assert.match(JSON.stringify(follow.body), /Hand it to them instead/);

  // given to Fiona, it is hers to read; taken back, it is closed to her again
  await data("tasks.assign", ben, { taskId, slot: "approver", to: { kind: "person", id: FIONA }, idempotencyKey: key() });
  assert.equal((await s.call("tasks.get", fiona, { taskId })).status, 200, "whoever it is handed to reads it");
  await data("tasks.assign", fiona, { taskId, slot: "approver", to: { kind: "person", id: BEN }, idempotencyKey: key() });
  assert.notEqual((await s.call("tasks.get", fiona, { taskId })).status, 200, "and no longer when it is somebody else's");

  // the held request learns who it waits for from the hand-over, a moment later
  await s.d.hooks?.pump?.();

  // he allows the words he read: the card he opened says which
  const { digest } = (await data("tasks.get", ben, { taskId })).task;
  assert.ok(digest, "the card says which words he read");
  await data("tasks.act", ben, { taskId, action: "approve", digest });
  // she was told of it while it was hers, and keeps that one line; the request itself stays closed
  assert.deepEqual((await found(asPerson(fiona))).filter((x) => !x.startsWith("notifications.list")), [], "Fiona, after the yes");
}, ["files", "mail", "search", "notifications"]);

