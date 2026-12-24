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

test("a script works through 200 records and hands back only the answer; every call runs as the agent through the same invoke", async () => {
  const r = rig();
  const { out, content } = await r.answer({
    script: `let n = 0; for (let i = 0; i < 200; i++) { const t = await tool("tasks_get", { taskId: "tsk_" + String(i).padStart(6, "0") }); if (t.task.id.endsWith("7")) n++; } return n;`,
  });
  assert.equal(out.kind, "result");
  assert.deepEqual(content.data, { result: 20, steps: 200 });
  assert.equal(r.calls.length, 200);
  assert.ok(r.calls.every((c) => c.cap === "tasks.get" && (c.principal as { kind: string }).kind === "agent"));
  assert.equal(r.runs.size, 0, "a finished script leaves nothing behind");
});

const WRITES = `await tool("tasks_create", { title: "first" }); await tool("tasks_create", { title: "needs a yes" }); const last = await tool("tasks_create", { title: "third" }); return last.task.id;`;

test("at a step that needs a yes the script stops; after the answer it goes on and no finished step is made again", async () => {
  const r = rig({ hold: (t) => t === "needs a yes" });
  const first = await r.run({ script: WRITES });
  assert.equal(first.kind, "held");
  assert.equal((first as { taskId: string }).taskId, "tsk_hold01");
  assert.equal((first as { of?: { cap: string } }).of?.cap, "tasks.create", "the card names the action that waits, not the script");
  assert.deepEqual(r.calls.map((c) => c.input["title"]), ["first", "needs a yes"]);
  const id = (first.result.content as { script: string }).script;

  const early = await r.run({ resume: id });
  assert.equal(early.kind, "held", "no answer yet: still waiting, and nothing runs");
  assert.equal((await r.run({ script: WRITES })).kind, "held", "sending the same script again does not start it over");
  assert.equal(r.calls.length, 2);

  const saved = r.host.load(r.who, id)!;
  assert.equal(answerStep(saved, "tsk_hold01", { ok: true, data: { task: { id: "tsk_done01" } } }), true);
  r.host.save(r.who, saved);
  const { content } = await r.answer({ resume: id });
  assert.deepEqual(content.data, { result: "tsk_new001", steps: 3 });
  assert.deepEqual(r.calls.map((c) => c.input["title"]), ["first", "needs a yes", "third"]);
});

test("a no is told to the script, which decides what to do; the refused step is not made", async () => {
  const r = rig({ hold: (t) => t === "needs a yes" });
  const script = `try { await tool("tasks_create", { title: "needs a yes" }); return "made"; } catch (e) { return e.message; }`;
  const first = await r.run({ script });
  const id = (first.result.content as { script: string }).script;
  const saved = r.host.load(r.who, id)!;
  answerStep(saved, "tsk_hold01", { ok: false, error: "A person did not approve this." });
  r.host.save(r.who, saved);
  const { content } = await r.answer({ resume: id });
  assert.equal(content.data?.result, "A person did not approve this.");
  assert.equal(r.calls.length, 1);
});

test("a change that was cut off half way is not made again after a restart; a read is", async () => {
  const r = rig();
  const script = `const out = []; for (const [n, i] of [["tasks_create", { title: "x" }], ["tasks_get", { taskId: "tsk_000001" }]]) { try { await tool(n, i); out.push("ok"); } catch (e) { out.push(e.message); } } return out;`;
  r.host.save(r.who, {
    id: "scr_cut",
    source: script,
    steps: [{ tool: "tasks_create", input: JSON.stringify({ title: "x" }), state: "started" }],
  });
  const { content } = await r.answer({ resume: "scr_cut" });
  const out = content.data?.result as string[];
  assert.match(out[0]!, /may or may not have happened/);
  assert.equal(out[1], "ok");
  assert.deepEqual(r.calls.map((c) => c.cap), ["tasks.get"]);
});

test("a call the agent may not make is refused inside a script as it is outside one, and no script reaches the server from an outside agent", async () => {
  const r = rig();
  const planning = ctx({ thread: { threadId: "thr_script", kind: "chat", planMode: true } });
  const { content } = await r.answer(
    { script: `try { await tool("tasks_create", { title: "x" }); return "made"; } catch (e) { return "refused"; }` },
    planning,
  );
  assert.equal(content.data?.result, "refused");
  assert.equal(r.calls.length, 0);

  const off = rig({ off: true });
  assert.equal((await off.run({ script: "return 1;" })).kind, "error");
});

test("a script reads nothing the agent's own lists take away, whether the list forbids or allows only", async () => {
  for (const rules of [{ deny: ["tasks"] }, { allow: ["run_script"] }]) {
    const r = rig();
    const { content } = await r.answer(
      { script: `try { await tool("tasks_get", { taskId: "tsk_000001" }); return "read"; } catch (e) { return "refused"; }` },
      { ...r.who, rules },
    );
    assert.equal(content.data?.result, "refused", JSON.stringify(rules));
    assert.equal(r.calls.length, 0);
  }
});

test("a script cannot start a script or ask a question, and a broken one says what it had already changed", async () => {
  const r = rig();
  const nested = await r.answer({ script: `try { await tool("run_script", { script: "return 1" }); } catch (e) { return e.message; }` });
  assert.match(String(nested.content.data?.result), /cannot be used inside a script/);
  const broken = await r.answer({ script: `await tool("tasks_create", { title: "made" }); null.boom();` });
  assert.equal(broken.out.kind, "error");
  assert.match(broken.content.error!.message, /Already done, do not do again: tasks_create/);
  assert.equal(r.runs.size, 0);
});

test("an answer too large for the model is refused", async () => {
  const r = rig();
  const big = await r.answer({ script: `return "x".repeat(40000);` });
  assert.equal(big.out.kind, "error");
  assert.match(big.content.error!.message, /Give back less/);
});

test("a script that runs too long is stopped, and its finished steps stay saved", async () => {
  const r = rig();
  const out = await runScript(
    {
      host: r.host,
      traceId: "trace_fixed",
      limits: { ...SCRIPT_LIMITS, ms: 1500 },
      isRead: () => true,
      call: async () => ({ kind: "result", traceId: "t", result: { ok: true, content: { data: 1 } } }),
    },
    r.who,
    { script: `await tool("tasks_get", {}); for (;;) {}` },
  );
  assert.equal(out.kind, "error");
  assert.match((out.result.content as { error: { message: string } }).error.message, /ran out of time after 1 steps/);
  assert.equal(r.runs.size, 1);
});

test("a tool forbidden while a script runs is refused from its next step on; lists that cannot be read stop the call", async () => {
  const r = rig();
  let now: { deny?: string[] } | null = {};
  const who = { ...r.who, rulesNow: async () => {
    if (now === null) throw new Error("unreadable");
    const was = now;
    now = r.calls.length === 0 ? {} : r.calls.length === 1 ? { deny: ["tasks"] } : null;
    return was;
  } };
  const { content } = await r.answer({
    script: `const got = []; for (let i = 0; i < 3; i++) { try { await tool("tasks_get", { taskId: "tsk_00000" + i }); got.push("ran"); } catch (e) { got.push("refused"); } } return got;`,
  }, who);
  assert.deepEqual(content.data?.result, ["ran", "ran", "refused"]);
  assert.equal(r.calls.length, 2);
});
