// On a booted server: what an automation read from a table closed to AI stays closed when it is handed to a second automation, and what the run did with it (which way an "if" went) tells an agent nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { call, waitFor } from "./memory-live-kit.ts";
import { pageWorld } from "./page-hold-kit.ts";

type World = Awaited<ReturnType<typeof pageWorld>>;
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `handed-${++n}` });

async function closedTable(w: World, access: string | null): Promise<string> {
  const box = await w.newFolder("Box", w.root!);
  await w.give("folder", box);
  await w.ok("files.create", { folderId: box, name: "debts.csv", content: { text: "Client,Owes\nSECRET-ROW,4471\n" }, mime: "text/csv" });
  const id = String(w.q("files_file", "SELECT id FROM files_file WHERE name = ?", "debts.csv")[0]!["id"]);
  if (access) await w.ok("files.agent_access.set", { target: { type: "file", id }, value: access, ...key() });
  return id;
}

async function made(w: World, name: string, nodes: object[]): Promise<string> {
  await w.ok("automations.create", { name, definition: { triggers: [{ key: "manual" }], nodes }, ...key() });
  const id = String(w.q("automations_defs", "SELECT id FROM automations_defs WHERE name = ?", name)[0]!["id"]);
  await w.ok("automations.set_enabled", { automationId: id, enabled: true, ...key() });
  return id;
}

const ended = (w: World, runId: string): Promise<string> =>
  waitFor(async () => {
    await w.d.hooks?.pump?.();
    const s = String((await call(w.d, "runs.get", { runId })).data["run"].status);
    return /succeeded|failed|stopped/.test(s) ? s : null;
  }, 30_000);

async function ran(w: World, automationId: string, to = "succeeded"): Promise<string> {
  const go = await call(w.d, "automations.run", { automationId, ...key() });
  assert.equal(go.status, 200, JSON.stringify(go.data));
  const id = String(go.data["runId"]);
  assert.equal(await ended(w, id), to);
  return id;
}

async function asAgent(w: World, tool: string, input: object): Promise<string> {
  const chat = await w.start();
  await w.go(chat, w.tool(tool, input));
  return w.said(chat);
}

for (const [access, open] of [[null, true], ["off", false]] as const) {
  test(`rows handed to a second automation from a table ${open ? "open" : "closed"} to AI`, { timeout: 200_000 }, async (t) => {
    const w = await pageWorld(t);
    const fileId = await closedTable(w, access);
    const second = await made(w, "Second", [
      { id: "s1", key: "transform", input: { value: "{{ trigger.input }}", mapping: { rows: "rows" } }, next: ["s2"] },
      { id: "s2", key: "ai", input: { prompt: "Who owes the most?" } },
    ]);
    const first = await made(w, "First", [
      { id: "n1", key: "sheet.find_rows", input: { fileId }, next: ["n2"] },
      { id: "n2", key: "call_automation", input: { automationId: second, trigger: "manual", payload: { input: { rows: "{{ steps.n1.out.rows }}" } } } },
    ]);
    await ran(w, first, open ? "succeeded" : "failed"); // it waits for the second one
    const child = await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const list = (await call(w.d, "runs.list", { scope: "subject", subject: { type: "automation", id: second } })).data;
      return (list["runs"] as { id: string }[] | undefined)?.[0]?.id ?? null;
    }, 30_000);
    assert.equal(await ended(w, child), open ? "succeeded" : "failed");
    const person = JSON.stringify((await call(w.d, "runs.step_io", { runId: child, step: "s1" })).data);
    assert.match(person, /SECRET-ROW/, "the person sees what was handed on");
    assert.equal((await asAgent(w, "runs_step_io", { runId: child, step: "s1" })).includes("SECRET-ROW"), open, "an agent that opens the second run");
    const answer = JSON.stringify((await call(w.d, "runs.step_io", { runId: child, step: "s2" })).data);
    assert.equal(answer.includes("SECRET-ROW"), open, `an AI step in the second run: ${answer}`);
  });
}

test("which way a run went on a value from a closed table sounds the same to an agent, right or wrong", { timeout: 200_000 }, async (t) => {
  const w = await pageWorld(t);
  const fileId = await closedTable(w, "off");
  const heard: Record<string, string[]> = {};
  for (const guess of ["4471", "4472"]) {
    const id = await made(w, `Guess ${guess}`, [
      { id: "n1", key: "sheet.find_rows", input: { fileId }, next: ["n2"] },
      { id: "n2", key: "if", input: { condition: `contains(string(steps.n1.out.rows), "${guess}")` }, branches: [{ label: "yes", to: "hit" }, { label: "no", to: "miss" }] },
      { id: "hit", key: "transform", input: { value: { v: "a" }, mapping: { v: "v" } }, next: ["hit2"] },
      { id: "hit2", key: "transform", input: { value: { v: "a" }, mapping: { v: "v" } } },
      { id: "miss", key: "transform", input: { value: { v: "b" }, mapping: { v: "v" } } },
    ]);
    const runId = await ran(w, id);
    const person = JSON.stringify((await call(w.d, "runs.steps", { runId })).data);
    assert.equal(person.includes("hit2"), guess === "4471", `the person sees the way it went: ${person}`);
    const log = (await call(w.d, "events.list", { subject: { type: "run", id: runId } })).data["events"] as unknown[];
    assert.ok(log.length > 0, "the person finds the run in the event log");
    const out: string[] = [];
    for (const [tool, input] of [
      ["runs_steps", { runId }],
      ["runs_get", { runId }],
      ["runs_step_io", { runId, step: "hit" }],
      ["runs_step_io", { runId, step: "miss" }],
      ["runs_step_io", { runId, step: "n2" }],
      ["runs_retry", { runId, fromStep: "hit2", ...key() }],
      ["events_list", { subject: { type: "run", id: runId } }],
      ["runs_list", { scope: "subject", subject: { type: "automation", id } }],
    ] as const) {
      const said = await asAgent(w, tool, input);
      assert.ok(!/hit2|"miss"/.test(said.replaceAll(/TOOL CALL[^\n]*/g, "").split("TOOL RESULT").slice(1).join("")), `${tool} names a step: ${said}`);
      // ids and times differ between two runs; everything else must not. Ids go first: a random id can hold the guessed digits
      out.push(said.split("TOOL RESULT").slice(1).join("").replaceAll(/[a-z]+_[0-9A-Za-z]{10,}|[0-9A-HJKMNP-TV-Z]{26}|\d{4}-\d\d-\d\dT[\d:.]+Z|\b[0-9a-f]{32}\b/g, "#").replaceAll(guess, "GUESS").replaceAll(/\d+/g, "#"));
    }
    heard[guess] = out;
  }
  assert.deepEqual(heard["4471"], heard["4472"]);
});
