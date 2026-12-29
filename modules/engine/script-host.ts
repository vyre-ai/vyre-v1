// The sandbox and the saved runs behind run_script (agent/src/tools/script.ts). The script runs as a small Node program inside the same wall as the agent's own programs, in an empty folder of its own,
// with no keys and no way out: its only door is the line protocol, and every call it asks for is made outside by the tool session. Saved runs live in a folder the sandbox cannot see.
import fs from "node:fs";
import path from "node:path";
import { createLocalLauncher } from "../../agent/src/drivers/cli/launcher.ts";
import { answerStep, SCRIPT_HARNESS, scriptHolder } from "../../agent/src/tools/script.ts";
import type { ScriptHost, ScriptProcess, ScriptReply, ScriptRun } from "../../agent/src/tools/script.ts";
import type { ToolCtx } from "../../agent/src/tools/types.ts";
import { sha256Hex } from "../../kernel/src/log/hash.ts";
import { bwrapOfflineCommand, SandboxError, seatbeltCommand } from "../../sandbox/src/index.ts";
import type { Roots, SandboxSpec } from "../../sandbox/src/index.ts";
import { layoutRoots, workFolder } from "./sandbox.ts";
import type { SandboxPlan } from "./sandbox.ts";
import { REASON } from "./held-notes.ts";
import { inQuotes } from "../../lib/in-quotes.ts";

export interface ScriptHostDeps {
  /** The data folder that holds work folders and saved runs; undefined when this host has none. */
  dataDir(): string | undefined;
  plan(): Promise<SandboxPlan>;
}

/** A saved run nobody came back to is dropped after a week. */
const KEEP_MS = 7 * 24 * 3600_000;
const ID = /^scr_[0-9a-f]{32}$/;
const FOLDER = "script-runs";

/**
 * The wall around a script's program: tighter than the one around an agent's own programs. It sees one empty folder of its own and nothing of the person's (the agent's scratch folder can hold sign-ins),
 * gets no environment of the server's and has no network. Where that cannot be promised (Windows, today) scripts do not run.
 */
export function scriptWrap(plan: SandboxPlan, person: string, argv: readonly string[], cwd: string): readonly string[] {
  const s = plan.sandbox;
  const spec: SandboxSpec = {
    id: `vyre-scr-${sha256Hex(person).slice(0, 16)}`,
    person,
    kind: "bwrap",
    mounts: [{ host: cwd, mode: "rw" }],
    egressHosts: [],
    env: {},
  };
  const roots: Roots = {
    work: [fs.realpathSync(path.join(plan.dataDir, layoutRoots().work))],
    scratch: [fs.realpathSync(path.join(plan.dataDir, layoutRoots().work))],
  };
  const programRead = "programRead" in s && s.programRead ? { programRead: s.programRead } : {};
  if (s.kind === "bwrap") {
    // The wall shows /usr only. A Node installed elsewhere (a version manager, /opt) is opened as that one file, never its folder: `~/bin/node` must not open the home folder.
    const program = argv[0] ?? "";
    const elsewhere = path.posix.isAbsolute(program) && !path.posix.normalize(program).startsWith("/usr/");
    const w = bwrapOfflineCommand(spec, roots, argv, {
      programRead: [...(programRead.programRead ?? []), ...(elsewhere ? [program] : [])],
    });
    return [w.cmd, ...w.args];
  }
  if (s.kind === "seatbelt") {
    // the profile lets a program out only to one local port; nothing listens on port 1
    const w = seatbeltCommand({ ...spec, kind: "seatbelt", scratch: cwd }, roots, argv, { proxyPort: 1, ...programRead });
    return [w.cmd, ...w.args];
  }
  throw new SandboxError("sandbox.unavailable", "scripts cannot run on this computer yet");
}

async function* linesOf(out: AsyncIterable<Uint8Array | string>): AsyncIterable<string> {
  const text = new TextDecoder();
  let rest = "";
  for await (const chunk of out) {
    rest += typeof chunk === "string" ? chunk : text.decode(chunk, { stream: true });
    if (rest.length > 2_000_000) return; // one line longer than any real call: the script is cut off
    const parts = rest.split("\n");
    rest = parts.pop() ?? "";
    for (const p of parts) if (p !== "") yield p;
  }
}

export interface EngineScriptHost extends ScriptHost {
  /** The answer to a held step of any saved run: written in, and the run's id returned; undefined when no script waits for it. */
  answered(taskId: string, answer: ScriptReply): string | undefined;
}

export function createScriptHost(d: ScriptHostDeps, now: () => number): EngineScriptHost {
  const folder = (): string => {
    const data = d.dataDir();
    if (!data) throw new Error("no data folder for scripts");
    const dir = path.join(data, FOLDER);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  };
  interface Saved extends ScriptRun {
    owner: string;
    at: number;
  }
  const ownerOf = (ctx: ToolCtx): string => `${ctx.space}|${ctx.agentId}|${ctx.asker}|${ctx.thread.threadId}`;
  const read = (id: string): Saved | undefined => {
    if (!ID.test(id)) return undefined;
    try {
      return JSON.parse(fs.readFileSync(path.join(folder(), `${id}.json`), "utf8")) as Saved;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
  };
  const write = (run: Saved): void => {
    const file = path.join(folder(), `${run.id}.json`);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(run), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  };
  const sweep = (): void => {
    const dir = folder();
    const old = (name: string): boolean => {
      try {
        const run = read(name.replace(/\.json$/, ""));
        return !!run && now() - run.at > KEEP_MS;
      } catch {
        return false;
      }
    };
    for (const name of fs.readdirSync(dir).filter(old)) fs.rmSync(path.join(dir, name), { force: true });
  };

  return {
    idFor: (ctx, source) => `scr_${sha256Hex(`${ownerOf(ctx)}|${source}`).slice(0, 32)}`,
    load(ctx, id) {
      const run = read(id);
      // another agent's, person's or chat's run is not there, whatever id is given
      return run && run.owner === ownerOf(ctx) ? { id: run.id, source: run.source, steps: run.steps } : undefined;
    },
    save(ctx, run) {
      write({ ...run, owner: ownerOf(ctx), at: now() });
    },
    remove(_ctx, id) {
      if (ID.test(id)) fs.rmSync(path.join(folder(), `${id}.json`), { force: true });
      sweep();
    },
    answered(taskId, answer) {
      if (!d.dataDir()) return undefined;
      // a damaged saved run is passed over: it must never stand between another script and its answer
      const takes = (id: string): boolean => {
        try {
          const run = read(id);
          if (!run || !answerStep(run, taskId, answer)) return false;
          write(run);
          return true;
        } catch {
          return false;
        }
      };
      return fs
        .readdirSync(folder())
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -5))
        .find(takes);
    },
    async start(ctx): Promise<ScriptProcess> {
      const data = d.dataDir();
      if (!data) throw new Error("no data folder for scripts");
      const plan = await d.plan();
      const cwd = workFolder(data, ctx.asker, ctx.thread.threadId, `script-${ctx.agentId}`);
      const node = (plan.sandbox as { node?: string }).node ?? process.execPath;
      const launcher = createLocalLauncher({ wrap: (argv) => scriptWrap(plan, ctx.asker, argv, cwd) });
      const child = await launcher.spawn({ argv: [node, "--max-old-space-size=256", "-e", SCRIPT_HARNESS], env: {}, cwd });
      return {
        lines: linesOf(child.stdout),
        send: (line) => child.write(`${line}\n`),
        kill: () => child.kill("SIGKILL"),
      };
    },
  };
}

let bound: EngineScriptHost | null = null;
/** Called when the engine starts: from here on run_script has a sandbox to run in. */
export function bindScriptHost(d: ScriptHostDeps, now: () => number): void {
  bound = createScriptHost(d, now);
  scriptHolder.host = bound;
}

/** A person answered a held call. When a saved script waits for it, the answer is written in and the words that tell the agent how to go on are returned. */
export function noteScriptAnswer(taskId: string, approved: boolean, result?: unknown, note?: string): string | undefined {
  const reply: ScriptReply = approved
    ? { ok: true, data: result ?? null }
    : { ok: false, error: `A person did not approve this${note ? `: ${inQuotes(note, REASON)}` : "."}` };
  const id = bound?.answered(taskId, reply);
  return id ? `This was a step of your script. Run run_script with {"resume":"${id}"} to go on; finished steps are not done again.` : undefined;
}
