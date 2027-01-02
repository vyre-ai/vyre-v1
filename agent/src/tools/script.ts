// Many steps in one go (design part 7). The model writes one short script; it runs in the agent's sandbox and asks for tools over a line protocol. This side makes each call with the same tool session as
// a single call, so access, asks and the activity log are the same. Every finished step is saved before the next starts: a script that stops for a yes, or is cut off, goes on without doing a step twice.
import { HostError, makeError } from "../../../host/src/routes/errors.ts";
import { canonical } from "./fill.ts";
import { modelError } from "./model-error.ts";
import type { ToolCtx } from "./types.ts";
import type { ToolOutcome } from "./call.ts";

export const SCRIPT_TOOL = "run_script";

/** The program inside the sandbox: stdin gives the source and then one reply per call, stdout asks for calls and says how it ended. */
export const SCRIPT_HARNESS = `
const readline = require("node:readline");
const write = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
console.log = console.info = console.warn = console.debug = (...a) => process.stderr.write(a.map(String).join(" ") + "\\n");
const waiting = new Map();
let asked = 0;
const tool = (name, input = {}) => new Promise((ok, bad) => {
  // written out before the number is taken: an input that cannot be sent (a BigInt) fails here and leaves no gap in the numbers
  const line = JSON.stringify({ t: "call", n: asked + 1, tool: String(name), input });
  const n = ++asked;
  waiting.set(n, { ok, bad });
  process.stdout.write(line + "\\n");
});
const run = async (source) => {
  const body = Object.getPrototypeOf(async () => {}).constructor;
  try {
    const value = await new body("tool", source)(tool);
    write({ t: "done", value: value === undefined ? null : value });
  } catch (e) {
    write({ t: "fail", message: String((e && e.message) || e) });
  }
  process.stdin.destroy();
};
let started = false;
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (!started) { started = true; run(m.source); return; }
  const w = waiting.get(m.n);
  if (!w) return;
  waiting.delete(m.n);
  if (m.ok) w.ok(m.data); else w.bad(new Error(m.error));
});
`;

export interface ScriptReply {
  ok: boolean;
  data?: unknown;
  error?: string;
}
export interface ScriptStep {
  tool: string;
  input: string;
  state: "started" | "done" | "held";
  reply?: ScriptReply;
  taskId?: string;
}
export interface ScriptRun {
  id: string;
  source: string;
  steps: ScriptStep[];
}

export interface ScriptProcess {
  lines: AsyncIterable<string>;
  send(line: string): Promise<void>;
  kill(): void;
}

export interface ScriptHost {
  /** The same agent, asker, chat and source give the same id, so a script sent again after a cut finds its saved steps. */
  idFor(ctx: ToolCtx, source: string): string;
  start(ctx: ToolCtx): Promise<ScriptProcess>;
  load(ctx: ToolCtx, id: string): ScriptRun | undefined;
  save(ctx: ToolCtx, run: ScriptRun): void;
  remove(ctx: ToolCtx, id: string): void;
}

/** The engine puts the sandbox and the saved runs here when it starts (modules/engine/script-host.ts). Unbound: the tool says it cannot run here. */
export const scriptHolder: { host: ScriptHost | null } = { host: null };

export interface ScriptLimits {
  source: number;
  calls: number;
  ms: number;
  output: number;
}
export const SCRIPT_LIMITS: ScriptLimits = { source: 20_000, calls: 1000, ms: 120_000, output: 30_000 };

/** Tools that end or park a turn, and the script tool itself. */
const NOT_IN_SCRIPT: ReadonlySet<string> = new Set([SCRIPT_TOOL, "ask_question", "wait_for"]);

export interface ScriptDeps {
  host: ScriptHost;
  call(name: string, input: unknown, callId: string): Promise<ToolOutcome>;
  /** A read changes nothing, so after a cut it may simply be made again. */
  isRead(name: string): boolean;
  traceId: string;
  limits?: ScriptLimits;
}

type HeldOf = { cap: string; input: unknown };

interface Line {
  t?: string;
  n?: number;
  tool?: string;
  input?: unknown;
  value?: unknown;
  message?: string;
}

const refuse = (deps: ScriptDeps, message: string): ToolOutcome => {
  const error = makeError("validation.bad_input", deps.traceId, { message, details: { tool: SCRIPT_TOOL } });
  return { kind: "error", error, result: { ok: false, content: { error: modelError(error) } } };
};

const replyOf = (out: ToolOutcome): ScriptReply => {
  if (out.kind === "error") return { ok: false, error: out.error.message };
  const content = out.result.content as { data?: unknown } | null;
  return { ok: true, data: content && typeof content === "object" && "data" in content ? content.data : content };
};

const parse = (line: string): Line | null => {
  try {
    return JSON.parse(line) as Line;
  } catch {
    return null; // something the script printed by itself
  }
};

/** One call the script asked for: the saved answer if this step was done before, else the call itself, saved before and after. Null means it waits for a yes. */
async function step(
  deps: ScriptDeps,
  ctx: ToolCtx,
  run: ScriptRun,
  n: number,
  name: string,
  input: unknown,
): Promise<ScriptReply | { taskId: string; of?: HeldOf } | { wrongPath: true }> {
  const asked = canonical(input);
  const was = run.steps[n - 1];
  const settle = (s: ScriptStep, reply: ScriptReply): ScriptReply => {
    s.state = "done";
    s.reply = reply;
    deps.host.save(ctx, run);
    return reply;
  };
  if (was) {
    if (was.tool !== name || was.input !== asked) return { wrongPath: true };
    if (was.state === "done" && was.reply) return was.reply;
    if (!deps.isRead(name))
      return settle(was, { ok: false, error: "This step was cut off and may or may not have happened. Check before doing it again." });
  }
  const s: ScriptStep = { tool: name, input: asked, state: "started" };
  run.steps[n - 1] = s;
  if (NOT_IN_SCRIPT.has(name)) return settle(s, { ok: false, error: `${name} cannot be used inside a script.` });
  deps.host.save(ctx, run);
  let out: ToolOutcome;
  try {
    out = await deps.call(name, input, `${run.id}:${n}`);
  } catch (e) {
    return settle(s, { ok: false, error: e instanceof HostError ? e.error.message : "The call failed." });
  }
  if (out.kind === "held") {
    s.state = "held";
    s.taskId = out.taskId;
    deps.host.save(ctx, run);
    return { taskId: out.taskId, ...(out.of ? { of: out.of } : {}) };
  }
  return settle(s, replyOf(out));
}

/** The saved scripts running right now: a second copy of one would make its changes twice. */
const running = new Set<string>();

export async function runScript(deps: ScriptDeps, ctx: ToolCtx, input: unknown): Promise<ToolOutcome> {
  const limits = deps.limits ?? SCRIPT_LIMITS;
  const given = (input ?? {}) as { script?: unknown; resume?: unknown };
  let found: ScriptRun | undefined;
  if (typeof given.resume === "string") {
    found = deps.host.load(ctx, given.resume);
    if (!found) return refuse(deps, "There is no saved script with that id. It may have finished already.");
  } else {
    if (typeof given.script !== "string" || given.script.trim() === "")
      return refuse(deps, "Give a script, or resume with the id of a saved one.");
    if (given.script.length > limits.source) return refuse(deps, `The script is longer than ${limits.source} characters.`);
    const id = deps.host.idFor(ctx, given.script);
    found = deps.host.load(ctx, id) ?? { id, source: given.script, steps: [] };
  }
  const run = found;
  const waitingAt = run.steps.find((s) => s.state === "held");
  if (waitingAt) return held(deps, run.id, waitingAt.taskId ?? "");

  if (running.has(run.id)) return refuse(deps, "This script is already running. Wait for it to answer.");
  running.add(run.id);
  try {
    return await execute(deps, ctx, run, limits);
  } finally {
    running.delete(run.id);
  }
}

async function execute(deps: ScriptDeps, ctx: ToolCtx, run: ScriptRun, limits: ScriptLimits): Promise<ToolOutcome> {
  const proc = await deps.host.start(ctx);
  // false when the program is gone (out of time, or it ended by itself): what is done stays saved
  const say = async (line: string): Promise<boolean> => {
    try {
      await proc.send(line);
      return true;
    } catch {
      return false;
    }
  };
  // calls are numbered by the program in the order it makes them; a line out of order is not from a call
  let calls = 0;
  let timedOut = false;
  const deadline = AbortSignal.timeout(limits.ms);
  const stop = (): void => {
    timedOut = true;
    proc.kill();
  };
  deadline.addEventListener("abort", stop, { once: true });
  const finished = (): number => run.steps.filter((s) => s.state === "done").length;
  /** The script cannot go on: its steps are forgotten, and the model is told what already changed. */
  const over = (message: string): ToolOutcome => {
    const changed = run.steps.filter((s) => s.state === "done" && s.reply?.ok && !deps.isRead(s.tool)).map((s) => s.tool);
    deps.host.remove(ctx, run.id);
    return refuse(deps, changed.length > 0 ? `${message} Already done, do not do again: ${changed.join(", ")}.` : message);
  };
  try {
    await say(JSON.stringify({ source: run.source }));
    for await (const line of proc.lines) {
      const m = parse(line);
      if (!m) continue;
      if (m.t === "fail") return over(`The script failed: ${String(m.message)}.`);
      if (m.t === "done") {
        const size = JSON.stringify(m.value ?? null).length;
        if (size > limits.output)
          return over(`The script gave back ${size} characters and the limit is ${limits.output}. Give back less.`);
        const steps = finished();
        deps.host.remove(ctx, run.id);
        return {
          kind: "result",
          traceId: deps.traceId,
          result: { ok: true, content: { data: { result: m.value ?? null, steps } } },
        };
      }
      if (m.t !== "call" || typeof m.n !== "number" || typeof m.tool !== "string") continue;
      if (m.n !== calls + 1) return over("The script wrote its own call line, so it was stopped.");
      if (++calls > limits.calls) return over(`A script may make at most ${limits.calls} calls.`);
      const did = await step(deps, ctx, run, m.n, m.tool, m.input ?? {});
      if ("wrongPath" in did)
        return over("The script did not take the same path as before, so it was stopped before doing anything twice.");
      if ("taskId" in did) return held(deps, run.id, did.taskId, did.of);
      if (!(await say(JSON.stringify({ n: m.n, ...did })))) break;
    }
    // the process ended without saying how: what is done stays saved, so the same script goes on from there
    return refuse(
      deps,
      `${timedOut ? "The script ran out of time" : "The script stopped early"} after ${finished()} steps. They are saved: run run_script with {"resume":"${run.id}"} to go on.`,
    );
  } finally {
    deadline.removeEventListener("abort", stop);
    proc.kill();
  }
}

function held(deps: ScriptDeps, id: string, taskId: string, of?: HeldOf): ToolOutcome {
  return {
    kind: "held",
    ...(of ? { of } : {}),
    taskId,
    traceId: deps.traceId,
    result: {
      ok: false,
      content: {
        held: true,
        taskId,
        script: id,
        message: `Waiting for approval. This step was not done yet, so do not say it was, and do not give the person a task number or id. The script is saved. After the answer, run run_script with {"resume":"${id}"}. Finished steps are not done again.`,
      },
    },
  };
}

/** The answer to a held step, written into the saved script. False when the run does not wait for that task. */
export function answerStep(run: ScriptRun, taskId: string, answer: ScriptReply): boolean {
  const s = Array.isArray(run.steps) ? run.steps.find((x) => x?.state === "held" && x.taskId === taskId) : undefined;
  if (!s) return false;
  s.state = "done";
  s.reply = answer;
  delete s.taskId;
  return true;
}
