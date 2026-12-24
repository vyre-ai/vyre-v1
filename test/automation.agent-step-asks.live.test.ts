// On a booted server: an agent whose chat read a stranger's mail shares a file with somebody. By itself or through an automation it writes and runs, it waits for a yes, once. In a clean chat both go through.
import assert from "node:assert/strict";
import test from "node:test";
import { call, waitFor } from "./memory-live-kit.ts";
import { pageWorld } from "./page-hold-kit.ts";

test("an agent that read something from outside does not get round the question by putting the step in an automation", { timeout: 110_000 }, async (t) => {
  const w = await pageWorld(t);
  const box = await w.newFolder("Box", w.root!);
  await w.give("folder", box);
  const file = async (name: string): Promise<string> => {
    await w.ok("files.create", { folderId: box, name, content: { text: "<p>x</p>" }, mime: "text/html" });
    return String(w.q("files_file", "SELECT id FROM files_file WHERE name = ?", name)[0]!["id"]);
  };
  const share = (fileId: string): object => ({ fileId, subject: { kind: "person", id: "usr_tess" }, level: "view" });
  const shares = (): number => w.q("gate_holds", "SELECT 1 AS x FROM gate_holds WHERE cap_name = \x27files.share\x27 AND state = \x27held\x27").length;
  const dirty = async (): Promise<string> => {
    const x = await w.start();
    await w.sayIn(x, "TOOL inbox_needs_match {}", () => w.q("gate_taint", "SELECT 1 AS x FROM gate_taint WHERE thread_id = ?", x).length > 0);
    return x;
  };
  for (const [name, chat, asks] of [["clean", w.start, 0], ["dirty", dirty, 1]] as const) {
    const [a, b] = [await file(`${name}-a.html`), await file(`${name}-b.html`)];
    let before = shares();
    await w.go(await chat(), w.tool("files_share", { ...share(a), idempotencyKey: `s-${name}` }));
    assert.equal(shares() - before, asks, `${name}: the agent shares it itself`);
    before = shares();
    const y = await chat();
    await w.go(y, w.tool("automations_create", { name, definition: { triggers: [{ key: "manual" }], nodes: [{ id: "s", key: "files.share", input: share(b) }] }, idempotencyKey: `c-${name}` }));
    const id = String(w.q("automations_defs", "SELECT id FROM automations_defs WHERE name = ?", name)[0]!["id"]);
    await w.go(y, w.tool("automations_run", { automationId: id, idempotencyKey: `r-${name}` }));
    const run = String(w.q("automations_runs", "SELECT run_id FROM automations_runs WHERE automation_id = ?", id)[0]!["run_id"]);
    const end = await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const status = String((await call(w.d, "runs.get", { runId: run })).data["run"].status);
      return /succeeded|failed|stopped|waiting/.test(status) ? status : null;
    }, 20_000);
    assert.equal(end, asks ? "waiting" : "succeeded", `${name}: through an automation`);
    assert.equal(shares() - before, asks, `${name}: asked as often as it should`);
  }
});
