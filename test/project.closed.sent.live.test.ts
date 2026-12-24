// What a closed project sends to the device of somebody who is not in it: the live updates, catching up after being away, and the first fill of a new device. None may hold a word or an id of what is in there.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { assistantReady, bootHour, twoMembers } from "./support/member-hour.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const WORD = "Zanzibar";
const TELL = "Montevideo";
let h: Any, a: Any, b: Any;
let k = 0;
const sockets: WebSocket[] = [];
const got: Record<string, string[]> = { a: [], b: [] };

before(async () => {
  h = await bootHour("project-closed-sent");
  ({ a, b } = await twoMembers(h));
  await assistantReady(a);
  await assistantReady(b);
  for (const [name, p] of Object.entries({ a, b })) {
    const ws = new WebSocket(`${h.d.url.replace(/^http/, "ws")}/sync/v1/ws`, { headers: { authorization: `Bearer ${p.token}` } } as never);
    ws.addEventListener("message", (e) => got[name]!.push(String(e.data)));
    await new Promise<void>((yes, no) => {
      ws.addEventListener("open", () => yes());
      ws.addEventListener("error", () => no(new Error("the live line did not open")));
    });
    ws.send(JSON.stringify({ t: "hello", hello: { deviceId: `dev_${name}`, deviceClass: "web", appVersion: "1.2.3", registryHash: "unknown", cursor: 0, epoch: 0, replica: { entities: {} } } }));
    sockets.push(ws);
  }
}, { timeout: 300_000 });
after(async () => {
  for (const s of sockets) s.close();
  await h.stop();
});

const pull = async (p: Any): Promise<string> => {
  const r = await fetch(`${h.d.url}/sync/v1/pull`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${p.token}` }, body: JSON.stringify({ cursor: 0, epoch: 0, limit: 5000 }) });
  assert.equal(r.status, 200);
  return r.text();
};
// the live line only says that something changed; the device then asks for it
const arrives = async (p: Any, word: string): Promise<void> => {
  const end = Date.now() + 30_000;
  while (!(await pull(p)).includes(word)) {
    assert.ok(Date.now() < end, `${word} never arrived`);
    await h.d.hooks!.pump();
    await new Promise((r) => setTimeout(r, 50));
  }
};
const fill = async (p: Any): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  out["catching up"] = await pull(p);
  const entities = ((await p.call("sync.entities", { deviceClass: "web" })).entities as Any[]).map((e) => String(e.entity));
  const begin = await p.call("sync.snapshot.begin", { entities, deviceClass: "web" });
  for (const pl of begin.plan as Any[]) {
    let text = "";
    let next: string | undefined;
    do {
      const page: Any = await p.call("sync.snapshot.page", { entity: pl.entity, asOf: begin.asOfSeq, ...(next ? { after: next } : {}) });
      text += JSON.stringify(page);
      next = page.next ?? undefined;
    } while (next);
    out[`first fill, ${pl.entity}`] = text;
  }
  out["events"] = JSON.stringify(await p.call("events.since", { after: 0, limit: 1000 }));
  return out;
};

test("nothing from a closed project is sent to the device of somebody outside it", { timeout: 250_000 }, async () => {
  const ids: Record<string, string> = {};
  const put = async (cap: string, input: object): Promise<Any> => a.call(cap, { ...input, idempotencyKey: `sent-${++k}` });
  const P = await put("projects.create", { type: "project", title: "Plan" });
  await put("access.audience_set", { resource: { type: "record", id: P.recordId }, audience: "added" });
  await h.d.hooks!.pump();
  const seen = got["b"]!.length;
  Object.assign(ids, { project: P.projectId, record: P.recordId });
  await put("records.update", { type: "project", recordId: P.recordId, patch: { title: `${WORD} plan` } });
  const project = (await a.call("projects.get", { projectId: P.projectId })).project;
  const agent = (await put("agents.create", { name: "Helper", projectId: P.projectId })).agent;
  ids.task = (await put("tasks.create", { title: `${WORD} task`, assigned: { kind: "person", id: project.lead }, recordId: P.recordId })).task.id;
  const folder = (await put("files.folder.create", { name: `${WORD} folder`, parentId: P.folderId })).folder;
  ids.folder = folder.folderId;
  ids.file = (await put("files.create", { folderId: folder.folderId, name: `${WORD}.md`, content: { text: WORD } })).file.fileId;
  const thread = (await put("threads.start", { kind: "chat", projectId: P.projectId, agentIds: [agent.agentId], title: `${WORD} thread` })).thread.threadId;
  ids.thread = thread;
  await put("chat.post", { threadId: thread, body: `${WORD} message` });
  await put("forum.post", { body: `${WORD} post`, place: "project", projectId: P.projectId });
  await put("goals.create", { title: `${WORD} goal`, finish: { kind: "number", line: `${WORD} number`, target: 10, source: { kind: "records", type: "contact" } }, deadline: 1999999999000, leadAgentId: agent.agentId, projectId: P.projectId });
  await put("memory.remember", { text: `${WORD} fact`, projectId: P.projectId });
  // something everybody may see, last: when it is there, all that came before it has been sent
  await put("projects.create", { type: "project", title: `${TELL} plan` });
  await arrives(b, TELL);
  await arrives(a, WORD);

  for (const [what, id] of Object.entries(ids)) assert.ok(id, `no id for ${what}`);
  const mine = await fill(a);
  assert.ok(Object.values(mine).some((x) => x.includes(WORD)), "the owner's own device gets the project");
  const shows: string[] = [];
  const live = got["b"]!.slice(seen);
  assert.ok(live.length > 0, "the live line of somebody outside was open");
  for (const [door, text] of [...live.map((x) => ["live", x] as const), ...Object.entries(await fill(b))])
    for (const [what, find] of [["a word of it", WORD], ...Object.entries(ids)] as [string, string][]) {
      const at = text.indexOf(find);
      if (at >= 0) shows.push(`${door} (${what}): ${text.slice(Math.max(0, at - 160), at + 90)}`);
    }
  assert.deepEqual([...new Set(shows)], []);
});
