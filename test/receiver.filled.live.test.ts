// What an agent wrote and a person accepted asks again for every receiver a Run puts where Vyre can not check it, and the question shows it. A stand-in site records what is really sent.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, newAgent, say, seededDir } from "./memory-live-kit.ts";
test("a yes to one send never carries to another receiver: a form that starts with &, a link with the receiver in its path, a code step handed the receiver or with it written into its code", { timeout: 400_000 }, async (t) => {
  const dir = seededDir();
  const seen: string[] = [];
  const d = await boot(dir, undefined, undefined, { now: () => Date.now(), seams: { drivers: { setDocumentNetwork: () => ({
    lookup: async () => ["93.184.216.34"], fetch: async () => { throw new Error("pinned"); },
    connect: async (r: { method: string; url: URL; body?: unknown }) => { seen.push(`${r.method} ${r.url.href} ${r.body ?? ""}`); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); } }) } } } as unknown as Parameters<typeof boot>[4]);
  t.after(async () => { await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  type Row = Record<string, string>;
  const rows = (sql: string, ...a: string[]): Row[] => {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
      if (!f.endsWith(".db")) continue;
      const db = new DatabaseSync(`${dir}/${f}`, { readOnly: true });
      try { if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gate_grants'").get()) return db.prepare(sql).all(...a) as Row[]; } finally { db.close(); }
    }
    throw new Error("no gate tables");
  };
  const yeses = (id: string) => rows("SELECT step_id, target FROM gate_grants WHERE kind='standing' AND subject_id=? ORDER BY 1,2", id).map((r) => `${r.step_id} ${r.target}`);
  let n = 0;
  type Data = { automation: { id: string } };
  const go = async (cap: string, input: object): Promise<Data> => { const r = await call(d, cap, input as never); assert.equal(r.status, 200, `${cap} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data as Data; };
  await connect(d);
  const agent = await newAgent(d, "Starry");
  const http = (url: string) => ({ triggers: [{ key: "manual" }], nodes: [{ id: "post", key: "http_request", input: { method: "POST", url, body: "Hi" } }] });
  const held = () => rows("SELECT * FROM gate_holds WHERE state = 'held'");
  const settle = async () => { for (let i = 0; i < 8; i++) { await d.hooks!.pump!(); await new Promise((r) => setTimeout(r, 300)); } };
  const O = "{{ trigger.input.n }}";
  const web = (more: object) => ({ triggers: [{ key: "manual" }], nodes: [{ id: "post", key: "http_request", input: { method: "POST", url: "https://api.acme.test/send", ...more } }] });
  const R = [{ n: "+66810000001" }, { n: "+66819999999" }];
  const cases: [string, object][] = [
    ["web-path", web({ url: `https://api.acme.test/users/${O}/send`, text: "Hi" })],
    ["web-ampform", web({ text: `&to=${O}&text=Hi` })],
    ["code-input", { triggers: [{ key: "manual" }], nodes: [{ id: "post", key: "code", input: { source: "export default async (i) => { await fetch('https://api.acme.test/send', { method: 'POST', body: JSON.stringify(i) }); return {}; }", input: { to: O }, hosts: ["api.acme.test"] } }] }],
    ["code-written", { triggers: [{ key: "manual" }], nodes: [{ id: "post", key: "code", input: { source: `export default async () => { await fetch("https://api.acme.test/send", { method: "POST", body: "${O}" }); return {}; }`, hosts: ["api.acme.test"] } }] }],
  ];
  for (const [l, def] of cases) {
    const id = (await go("automations.create", { name: l, definition: http("https://api.acme.test/x"), idempotencyKey: `s-${++n}` })).automation.id as string;
    await go("access.share", { resource: { type: "automation", id }, subject: { kind: "agent", id: agent.id }, level: "edit", idempotencyKey: `s-${++n}` });
    await say(d, agent.id, `TOOL automations_draft_propose ${JSON.stringify({ automationId: id, definition: def, summary: "x" })}`, `s-${++n}`);
    await go("automations.proposal.accept", { automationId: id });
    await go("automations.set_enabled", { automationId: id, enabled: true });
    for (const p of R) {
      const old = new Set(held().map((x) => x.id)), from = seen.length;
      await go("automations.run", { automationId: id, payload: { ...p, input: p }, idempotencyKey: `s-${++n}` });
      await settle();
      const mine = held().filter((x) => !old.has(x.id));
      assert.equal(mine.length, 1, `${l}: ${p.n} waits for a yes`);
      assert.deepEqual(seen.slice(from), [], `${l}: nothing left before the yes for ${p.n}`);
      const card = JSON.stringify((await go("tasks.get", { taskId: mine[0].task_id })));
      assert.ok(card.includes(p.n), `${l}: the question shows ${p.n}`);
      await go("tasks.act", { taskId: mine[0].task_id, action: "approve" });
      await settle();
    }
    await call(d, "automations.set_enabled", { automationId: id, enabled: false } as never);
  }
});
