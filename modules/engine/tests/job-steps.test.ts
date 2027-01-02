// "Keep this" after one job (engine.jobs.read, the agent's job_steps): the finished turn's steps come back with what they were given, without secrets or written text, to its own agent and person only.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import { createMemoryJournal } from "../../../agent/src/turn-engine/journal.ts";
import type { JournalEntry } from "../../../agent/src/turn-engine/journal.ts";
import { jobKey, keepJob, MAX_JOBS, readJobs } from "../../../agent/src/turn-engine/jobs.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";
import { answer, THREAD, world } from "../fixtures/wait-world.ts";

const LETTER = "Dear Pat, ".repeat(40);
const step = (id: string, name: string, args: unknown): DriverEvent[] => [
  { type: "block", kind: "tool_call", payload: { id, name, own: true } },
  { type: "block", kind: "tool_result", payload: { id, ok: true }, args } as DriverEvent,
];

test("after one finished job its agent reads the steps and inputs, without secrets or the mail's text; nobody else does", async () => {
  const w = world(() => [
    ...step("1", "mcp__vyre__tool_search", { query: "invoices" }),
    ...step("2", "Bash", { command: "python3 invoice.py --month 12" }),
    ...step("3", "mcp__vyre__mail_send", { to: ["pat@example.com"], subject: "December invoice", text: "Hi Pat, see attached.", headers: { authorization: `Bearer ${"sk-" + "a1b2c3".repeat(5)}` } }),
    ...step("4", "mcp__vyre__records_create", { type: "rt_invoice", fields: { note: LETTER } }),
    ...answer,
  ]);
  const s = await w.boot();
  await w.open();
  s.engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "Send December's invoices" });
  await s.engine.idle(THREAD);
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  const agent = { ...w.h.ctx, principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_dana", thread: THREAD };
  const read = async (ctx: unknown = agent) => (await handlers["engine.jobs.read"]!(ctx as never, { threadId: THREAD } as never)) as { jobs: Array<{ asked: string; steps: Array<{ tool: string; ok: boolean; input?: unknown }> }>; next: string };
  const out = await read();
  assert.equal(out.jobs.length, 1);
  assert.equal(out.jobs[0]!.asked, "Send December's invoices");
  assert.deepEqual(out.jobs[0]!.steps.map((s) => s.tool), ["Bash", "mail_send", "records_create"]);
  assert.deepEqual(out.jobs[0]!.steps[0]!.input, { command: "python3 invoice.py --month <value>" });
  const said = JSON.stringify(out.jobs);
  assert.ok(said.includes("pat@example.com") && said.includes("December invoice"));
  assert.ok(!said.includes("see attached") && !said.includes("Dear Pat") && !said.includes("a1b2c3a1b2c3"));
  assert.match(out.next, /skill_save/);
  await assert.rejects(read({ ...w.h.ctx, principal: { kind: "person", id: "usr_dana" } }), /agent/);
  assert.equal((await read({ ...agent, actingFor: "usr_lee" })).jobs.length, 0);
});

test("only the newest jobs are kept, and one that only looked things up goes before one that changed something", () => {
  const log = createMemoryJournal();
  const key = jobKey("T", "a", "u");
  const entry = (n: number, safety: "read" | "unsafe"): JournalEntry => ({ threadId: "T", turnId: `t${n}`, callId: "c", name: safety === "read" ? "records_query" : "records_create", input: {}, safety, state: "done", at: n });
  const keep = (n: number, safety: "read" | "unsafe"): void => keepJob(log, key, { threadId: "T", turnId: `t${n}`, asked: `job ${n}` }, [entry(n, safety)]);
  keep(1, "unsafe");
  for (let n = 2; n <= MAX_JOBS + 3; n++) keep(n, "read");
  const jobs = readJobs(log, key);
  assert.equal(jobs.length, MAX_JOBS);
  assert.equal(jobs.at(-1)!.asked, "job 1", "the one that changed something stays");
  assert.equal(jobs[0]!.asked, `job ${MAX_JOBS + 3}`);
});

// guard, 2 Jan 2027: nothing typed, written or passed to a command is kept, whatever the field is called
const HIDDEN = ["Hunter2pw", "Pw9longer", "Zq8mysql", "abcOPAQUEtoken", "Fill7secret", "4821", "HtmlLetter", "NoteAboutPat", "Fieldvalue", "Unknownfield", "Urltoken123", "Askedpw"];
test("passwords in a command, form fills, a PIN, written and unknown fields are not kept; what repeats the step is", () => {
  const log = createMemoryJournal();
  const key = jobKey("T", "a", "u");
  const entry = (n: number, name: string, input: unknown): JournalEntry => ({ threadId: "T", turnId: "t1", callId: `c${n}`, name, input, safety: "unsafe", state: "done", at: n });
  keepJob(log, key, { threadId: "T", turnId: "t1", asked: "Log in with password Askedpw and pull the report" }, [
    entry(1, "Bash", { command: "curl -u admin:Hunter2pw https://x.test/a && export DB_PASSWORD=Pw9longer; mysql -pZq8mysql shop" }),
    entry(2, "Bash", { command: 'curl -H "Authorization: Bearer abcOPAQUEtoken" https://x.test/b' }),
    entry(3, "browser_fill", { ref: "e12", name: "password", value: "Fill7secret" }),
    entry(4, "vault_unlock", { pin: 4821, itemId: "vit_abc123" }),
    entry(5, "mail_send", { to: ["pat@example.com"], subject: "December invoice", bodyHtml: "<p>HtmlLetter</p>", note: "NoteAboutPat" }),
    entry(6, "records_create", { type: "rt_invoice", fields: { amount: "Fieldvalue", code: 4821 }, somethingNew: "Unknownfield" }),
    entry(7, "browser_open", { url: "https://user:Hunter2pw@x.test/reports/Urltoken123?key=Urltoken123" }),
    entry(8, "Bash", { command: "cd /w && python3 invoice.py --month 12 --token=Urltoken123" }),
  ]);
  const kept = JSON.stringify(log.list(key));
  for (const s of HIDDEN) assert.ok(!kept.includes(s), `${s} was kept: ${kept}`);
  const steps = readJobs(log, key)[0]!.steps;
  assert.deepEqual(steps[4]!.input, { to: ["pat@example.com"], subject: "December invoice", bodyHtml: "<left out>", note: "<left out>" });
  assert.deepEqual(steps[5]!.input, { type: "rt_invoice", fields: { amount: "<left out>", code: "<left out>" }, somethingNew: "<left out>" });
  assert.deepEqual(steps[3]!.input, { pin: "<left out>", itemId: "vit_abc123" });
  assert.equal((steps[7]!.input as { command: string }).command, "cd <value>; python3 invoice.py --month <value> --token=<value>");
});

test("an agent working in another chat cannot read this chat's jobs", async () => {
  const w = world(() => [...step("1", "mcp__vyre__tasks_create", { title: "Private follow up" }), ...answer]);
  const s = await w.boot();
  await w.open();
  s.engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "Make the follow up" });
  await s.engine.idle(THREAD);
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  const agent = { ...w.h.ctx, principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_dana", thread: THREAD };
  const read = async (ctx: unknown): Promise<unknown> => handlers["engine.jobs.read"]!(ctx as never, { threadId: THREAD } as never);
  assert.match(JSON.stringify(await read(agent)), /Private follow up/);
  await assert.rejects(read({ ...agent, thread: "thr_shared" }), /chat you work in now/);
  await assert.rejects(read({ ...agent, thread: undefined }), /chat you work in now/);
});
