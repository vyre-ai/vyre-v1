// Many steps in one go (design part 7, test 6 of part 15): one short script works through many records and hands back only the answer. Each call inside passes the same checks as a single one. At a step
// that needs a yes it stops, and goes on after the answer without doing anything twice. The script runs here as a real program over the real line protocol; the sandbox around it is tested in the engine.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createToolSession } from "../src/tools/index.ts";
import { ctx, loadGenerated } from "../src/tools/harness.ts";
import { answerStep, runScript, SCRIPT_HARNESS, SCRIPT_LIMITS } from "../src/tools/script.ts";
import type { ScriptHost, ScriptRun } from "../src/tools/script.ts";
import type { Invoke } from "../../host/src/invoke.ts";

function rig(o: { hold?: (title: string) => boolean; off?: boolean } = {}) {
  const loaded = loadGenerated();
  const calls: Array<{ cap: string; input: Record<string, unknown>; principal: unknown }> = [];
  const invoke: Invoke = async (cap, input, seed) => {
    const given = input as Record<string, unknown>;
    calls.push({ cap, input: given, principal: seed.principal });
    const traceId = seed.trace?.traceId ?? "trace";
    if (cap === "tasks.create" && o.hold?.(String(given["title"])))
      return { status: "held", taskId: "tsk_hold01", traceId };
    return { status: "ok", output: { task: { id: given["taskId"] ?? "tsk_new001", title: `n ${calls.length}` } }, traceId };
  };
  const runs = new Map<string, string>();
  const host: ScriptHost = {
    idFor: (_c, source) => `scr_${source.length}`,
    start: async () => {
      const child = spawn(process.execPath, ["-e", SCRIPT_HARNESS], { stdio: ["pipe", "pipe", "ignore"] });
      child.stdin.on("error", () => undefined);
      return {
        lines: createInterface({ input: child.stdout }),
        send: async (line) => void child.stdin.write(`${line}\n`),
        kill: () => void child.kill("SIGKILL"),
      };
    },
    load: (_c, id) => (runs.has(id) ? (JSON.parse(runs.get(id)!) as ScriptRun) : undefined),
    save: (_c, run) => void runs.set(run.id, JSON.stringify(run)),
    remove: (_c, id) => void runs.delete(id),
  };
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    invoke,
    scripts: o.off ? null : host,
    levelFor: () => "manage",
    canEngineer: () => false,
    traceId: () => "trace_fixed",
  });
  session.preload("thr_script", ["run_script"]);
  const who = ctx({ thread: { threadId: "thr_script", kind: "chat", planMode: false } });
  const run = (input: unknown, as = who) => session.call(as, "run_script", input);
  const answer = async (input: unknown, as = who) => {
    const out = await run(input, as);
    return { out, content: out.result.content as { data?: { result: unknown; steps: number }; error?: { message: string }; script?: string } };
  };
  return { calls, runs, host, run, answer, who };
}

const WRITES = `await tool("tasks_create", { title: "first" }); await tool("tasks_create", { title: "needs a yes" }); const last = await tool("tasks_create", { title: "third" }); return last.task.id;`;
const ADD = `await tool("tasks_create", { title: "send invoice" }); await tool("tasks_create", { title: "send receipt" }); return "ok";`;

test("the same script sent twice at once makes each change once", async () => {
  const r = rig();
  await Promise.all([r.run({ script: ADD }), r.run({ script: ADD })]);
  assert.deepEqual(r.calls.map((c) => c.input["title"]).sort(), ["send invoice", "send receipt"]);
});

test("resume sent twice at once after a yes makes the later change once", async () => {
  const r = rig({ hold: (t) => t === "needs a yes" });
  const first = await r.run({ script: WRITES });
  const id = (first.result.content as { script: string }).script;
  const saved = r.host.load(r.who, id)!;
  answerStep(saved, "tsk_hold01", { ok: true, data: { task: { id: "tsk_done01" } } });
  r.host.save(r.who, saved);
  await Promise.all([r.run({ resume: id }), r.run({ resume: id })]);
  assert.equal(r.calls.filter((c) => c.input["title"] === "third").length, 1);
});

test("the script tool is not marked as a read, which the engine runs side by side and may run again", () => {
  assert.notEqual(loadGenerated().catalog.byName("run_script")!.effects, "read");
});

test("a script that writes its own call line is stopped, and no step is left that could break later", async () => {
  const saved: ScriptRun[] = [];
  const host: ScriptHost = {
    idFor: () => "scr_odd",
    start: async () => ({
      lines: (async function* () {
        yield JSON.stringify({ t: "call", n: 3, tool: "tasks_create", input: {} });
      })(),
      send: async () => undefined,
      kill: () => undefined,
    }),
    load: () => undefined,
    save: (_c, run) => void saved.push(run),
    remove: () => undefined,
  };
  const out = await runScript({ host, call: async () => assert.fail("no call is made"), isRead: () => false, traceId: "t" }, ctx(), { script: "x" });
  assert.equal(out.kind, "error");
  assert.deepEqual(saved, []);
});

test("a value that cannot be sent fails that one call and the script carries on", async () => {
  const s = rig();
  const out = await s.run({ script: `try { await tool("tasks_create", { title: 1n }); } catch (e) { return (await tool("tasks_create", { title: "after" })).task.id; }` });
  assert.equal(out.kind, "result");
});
