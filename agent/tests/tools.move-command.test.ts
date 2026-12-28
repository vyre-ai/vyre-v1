// Send now and Move to background: a person moves a command that is already running in the ordinary way.
import test from "node:test";
import assert from "node:assert/strict";
import { createToolSession } from "../src/tools/index.ts";
import type { BackgroundPort } from "../src/tools/call.ts";
import { commandsRunning, moveCommands } from "../src/tools/left-running.ts";
import { ctx, loadGenerated } from "../src/tools/harness.ts";
import { movedTo } from "../../lib/moved-commands.ts";
import type { Invoke } from "../../host/src/invoke.ts";

function rig(opts: { beginFails?: boolean } = {}) {
  const loaded = loadGenerated();
  const spans: Array<string | undefined> = [];
  const ends: Array<(output: unknown) => void> = [];
  const invoke: Invoke = (_cap, _input, seed) =>
    new Promise((resolve) => {
      spans.push(seed.trace?.spanId);
      ends.push((output) => resolve({ status: "ok", output, traceId: "t" }));
    });
  const began: string[] = [];
  const ended: Array<{ runId: string; ok: boolean; summary: string }> = [];
  const background: BackgroundPort = {
    graceMs: 30,
    begin: async () => {
      if (opts.beginFails) return null;
      const runId = `run_node${began.length + 1}`;
      began.push(runId);
      return { runId };
    },
    end: async (runId, o) => void ended.push({ runId, ok: o.ok, summary: o.summary }),
  };
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    invoke,
    levelFor: () => "manage",
    canEngineer: () => false,
    localPolicy: () => ({ kind: "allow" }) as never,
    background,
  });
  session.preload("T1", ["terminal_run"]);
  let n = 0;
  const run = (command: string) => session.call(ctx({ turnId: "trn_1", callId: `c${++n}` }), "terminal_run", { command });
  return { run, spans, ends, began, ended };
}
const turns = () => new Promise((r) => setImmediate(r));
async function started(n: number): Promise<void> {
  for (let i = 0; i < 200 && commandsRunning("T1") < n; i++) await turns();
  assert.equal(commandsRunning("T1"), n);
}
const contentOf = (out: unknown) => (out as { result: { content: Record<string, unknown> } }).result.content;
const done = { exitCode: 0, output: "built", durationMs: 41 * 60_000 };

test("a running command is moved when asked: its call answers at once, the command goes on, and its row ends when it does", async () => {
  const r = rig();
  const answer = r.run("npm run build");
  await started(1);
  assert.deepEqual(r.began, [], "nothing stands for a command nobody moved");
  assert.deepEqual(await moveCommands("T1"), ["run_node1"]);
  const c = contentOf(await answer);
  assert.equal(c["started"], true);
  assert.equal(c["runId"], "run_node1");
  assert.match(String(c["message"]), /moved this command to the background/);
  assert.match(String(c["message"]), /its tab is busy.*give your next command another tab \(session\)/i, "else the next command waits behind it");
  assert.equal(commandsRunning("T1"), 0, "it no longer holds the agent");
  assert.deepEqual(r.ended, []);
  assert.equal(movedTo(r.spans[0]), "run_node1", "a Stop on the row finds the command");
  r.ends[0]!(done);
  await turns();
  assert.deepEqual(r.ended, [{ runId: "run_node1", ok: true, summary: "Finished, exit 0 after 41 minutes." }]);
  assert.equal(movedTo(r.spans[0]), undefined, "nothing is kept of a command that ended");
});

test("two commands at once: both move, each with a row and a mark of its own", async () => {
  const r = rig();
  const both = [r.run("npm run build"), r.run("npm test")];
  await started(2);
  assert.deepEqual((await moveCommands("T1")).sort(), ["run_node1", "run_node2"]);
  await Promise.all(both);
  assert.notEqual(r.spans[0], r.spans[1]);
  assert.notEqual(movedTo(r.spans[0]), movedTo(r.spans[1]));
  for (const end of r.ends) end(done);
});

test("only the chat and the agent that were named are reached; an unmoved command gives its result as always", async () => {
  const r = rig();
  const answer = r.run("npm run build");
  await started(1);
  assert.deepEqual(await moveCommands("T2"), []);
  assert.deepEqual(await moveCommands("T1", { agentId: "agt_somebody_else" }), []);
  r.ends[0]!(done);
  assert.match(JSON.stringify(contentOf(await answer)), /built/);
  assert.equal(commandsRunning("T1"), 0);
});

test("no row can be made: the command is not moved, and the agent gets its result", async () => {
  const r = rig({ beginFails: true });
  const answer = r.run("npm run build");
  await started(1);
  assert.deepEqual(await moveCommands("T1"), []);
  r.ends[0]!(done);
  assert.match(JSON.stringify(contentOf(await answer)), /built/);
});

test("a command that ends while it is being moved leaves no row running", async () => {
  const r = rig();
  const answer = r.run("npm run build");
  await started(1);
  const moving = moveCommands("T1");
  r.ends[0]!(done);
  await moving;
  await answer;
  await turns();
  assert.equal(r.ended.length, r.began.length);
});

test("pressed twice, a command gets one row", async () => {
  const r = rig();
  const answer = r.run("npm run build");
  await started(1);
  await Promise.all([moveCommands("T1"), moveCommands("T1")]);
  await answer;
  assert.deepEqual(r.began, ["run_node1"]);
  r.ends[0]!(done);
});
