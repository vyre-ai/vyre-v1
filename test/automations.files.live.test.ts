// On a booted server: an automation reads a table that is closed to AI. The person who ran it sees the rows; an agent does not, not from the run's steps and not through an AI step after it.
import assert from "node:assert/strict";
import test from "node:test";
import { call, waitFor } from "./memory-live-kit.ts";
import { pageWorld } from "./page-hold-kit.ts";

test("rows an automation read from a table closed to AI reach the person and no agent", { timeout: 200_000 }, async (t) => {
  const w = await pageWorld(t);
  const box = await w.newFolder("Box", w.root!);
  await w.give("folder", box);
  let n = 0;
  const key = (): { idempotencyKey: string } => ({ idempotencyKey: `files-${++n}` });
  const table = async (name: string, access: string | null): Promise<string> => {
    await w.ok("files.create", { folderId: box, name, content: { text: "Client,Owes\nSECRET-ROW,4471\n" }, mime: "text/csv" });
    const id = String(w.q("files_file", "SELECT id FROM files_file WHERE name = ?", name)[0]!["id"]);
    if (access) await w.ok("files.agent_access.set", { target: { type: "file", id }, value: access, ...key() });
    return id;
  };
  const ran = async (name: string, nodes: object[]): Promise<{ id: string; status: string }> => {
    const chat = await w.start();
    await w.go(chat, w.tool("automations_create", { name, definition: { triggers: [{ key: "manual" }], nodes }, ...key() }));
    const automationId = String(w.q("automations_defs", "SELECT id FROM automations_defs WHERE name = ?", name)[0]!["id"]);
    const on = await call(w.d, "automations.set_enabled", { automationId, enabled: true, ...key() });
    assert.equal(on.status, 200, JSON.stringify(on.data));
    const go = await call(w.d, "automations.run", { automationId, ...key() });
    assert.equal(go.status, 200, JSON.stringify(go.data));
    const id = String(go.data["runId"]);
    const status = await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const s = String((await call(w.d, "runs.get", { runId: id })).data["run"].status);
      return /succeeded|failed|stopped|waiting/.test(s) ? s : null;
    }, 30_000);
    return { id, status };
  };
  for (const [name, access, open] of [["open", null, true], ["closed", "off", false], ["waits", "redact", false]] as const) {
    const fileId = await table(`${name}.csv`, access);
    const run = await ran(`Read ${name}`, [{ id: "n1", key: "sheet.find_rows", input: { fileId } }]);
    assert.equal(run.status, "succeeded", name);
    assert.match(JSON.stringify((await call(w.d, "runs.step_io", { runId: run.id, step: "n1" })).data), /SECRET-ROW/, `${name}: the person`);
    const chat = await w.start();
    await w.go(chat, w.tool("runs_step_io", { runId: run.id, step: "n1" }));
    assert.equal((await w.said(chat)).includes("SECRET-ROW"), open, `${name}: an agent that opens the run`);
    const ai = await ran(`Ask ${name}`, [
      { id: "n1", key: "sheet.find_rows", input: { fileId } },
      { id: "n2", key: "ai", input: { prompt: "Who owes the most?" } },
    ]);
    // the model stand-in answers with what it was asked, so its answer shows what reached it
    const answer = JSON.stringify((await call(w.d, "runs.step_io", { runId: ai.id, step: "n2" })).data);
    assert.equal(ai.status, open ? "succeeded" : "failed", `${name}: ${answer}`);
    assert.equal(answer.includes("SECRET-ROW"), open, `${name}: an AI step after it`);
    if (!open) assert.match(JSON.stringify((await call(w.d, "runs.steps", { runId: ai.id })).data), /not fully open to AI/);
  }
});

test("an agent that guesses a hidden cell of a table gets the same answer, right or wrong, and still works with the rest", { timeout: 100_000 }, async (t) => {
  const w = await pageWorld(t);
  const box = await w.newFolder("Box", w.root!);
  await w.give("folder", box);
  await w.ok("files.create", { folderId: box, name: "debts.csv", content: { text: "Name,City,Owes\nDana,Oslo,4471\nOla,Rome,7\n" }, mime: "text/csv" });
  const fileId = String(w.q("files_file", "SELECT id FROM files_file WHERE name = ?", "debts.csv")[0]!["id"]);
  await w.ok("files.marks.add", { target: { type: "file", id: fileId }, kind: "redact", shape: "span", text: "4471", idempotencyKey: "mark-1" });
  await w.ok("files.review", { fileId, idempotencyKey: "review-1" });
  let n = 0;
  const says = async (tool: string, input: object, change = true): Promise<string> => {
    const chat = await w.start();
    await w.go(chat, w.tool(tool, { fileId, ...input, ...(change ? { idempotencyKey: `guess-${++n}` } : {}) }));
    return w.said(chat);
  };
  const rows = await says("sheets_read_rows", {}, false);
  assert.match(rows, /Dana/);
  assert.match(rows, /REDACTED/);
  assert.ok(!/\b4471\b/.test(rows), rows);
  for (const guess of ["4471", "4472"]) {
    assert.match(await says("sheets_read_rows", { where: { Owes: guess } }, false), /has cells hidden from AI/, `a filter, ${guess}`);
    const changes: [string, object][] = [
      ["sheets_update_row", { key: { column: "Owes", value: guess }, values: { City: "Bergen" } }],
      ["sheets_update_row", { key: { column: "Name", value: "Dana" }, values: { Owes: guess } }],
      ["sheets_upsert_row", { match: ["Owes"], values: { Owes: guess, City: "Bergen" } }],
    ];
    for (const [tool, change] of changes) assert.match(await says(tool, change), /has cells hidden from AI/, `${tool} ${JSON.stringify(change)}`);
  }
  await says("sheets_update_row", { key: { column: "Name", value: "Dana" }, values: { City: "Tromso" } });
  const now = JSON.stringify((await call(w.d, "sheets.read_rows", { fileId })).data);
  assert.match(now, /Tromso/, "the cells it may read, it may change");
  assert.match(now, /4471/, "the hidden cell is as it was");
  assert.ok(!/Bergen|4472/.test(now), "no refused change was made");
});
