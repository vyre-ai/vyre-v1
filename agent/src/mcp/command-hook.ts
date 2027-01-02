// Before an engine's own command line runs a command, Vyre is asked (terminal.command.check): the same list, rules and Gate as the terminal tool. What cannot be read or checked does not run.
import type { Invoke } from "../../../host/src/invoke.ts";
import { HostError } from "../../../host/src/routes/errors.ts";
import { COMMAND_CAP } from "../../../lib/key-command.ts";
import { NO_INPUT } from "../drivers/cli/hooks-config.ts";
import { WAITS_FOR_YES } from "../../../lib/asked-elsewhere.ts";
import { GO_ON } from "../../../lib/work-rule.ts";

/** Tools that are nothing but a command line: a call of theirs that names no command is not let through unread. */
const SHELLS: ReadonlySet<string> = new Set(["Bash", "PowerShell", "run_terminal_cmd", "exec_command", "shell"]);
const UNREAD = "Vyre could not read this command, so it did not run.";
const UNCHECKED = "Vyre could not check this command just now, so it did not run. Try it once more; if it fails again, say so to the person.";
const quoted = (w: string): string => `'${w.replaceAll("'", "'\\''")}'`;

/** The command a tool is handed, whatever the tool is called; null when it is handed none, undefined when it is one nobody can read. */
export function commandIn(tool: string | undefined, input: unknown): string | null | undefined {
  if (tool === "apply_patch") return null; // Codex hands a patch over as its "command"
  const i = (input !== null && typeof input === "object" ? input : {}) as { command?: unknown; cmd?: unknown };
  const c = i.command ?? i.cmd;
  if (c === undefined || c === null) return tool !== undefined && SHELLS.has(tool) ? undefined : null;
  if (typeof c === "string") return c.trim() === "" ? undefined : c;
  return Array.isArray(c) && c.length > 0 && c.every((x) => typeof x === "string") ? (c as string[]).map(quoted).join(" ") : undefined;
}

/** Ways a command whose input is closed gets at what is typed after all: the terminal itself, or its output side, which is the same terminal. */
const TYPED = /\/dev\/tty(?![\w])|\/dev\/pts\/|<\s*&\s*[12]|<\s*\/dev\/(?:stdout|stderr|fd\/[12])|\/proc\/[^/\s]+\/fd\/[12]/;
const TYPING = "Vyre cannot see what is typed into a command that already runs, so this did not run. Give the whole command at once.";
/** For an engine that can type into a running command: why this one does not run, or the command with its input closed (null: it is no command line). */
export function closedInput(tool: string | undefined, input: unknown): { block: string } | { command: string | null } {
  const c = commandIn(tool, input);
  if (c === undefined) return { block: UNREAD };
  if (c === null) return { command: null };
  return TYPED.test(c) ? { block: TYPING } : { command: NO_INPUT + c };
}

/** What a tool was handed, as the agent wrote it: after a call Codex names the command with its input closed. */
export function asWritten(input: unknown): unknown {
  const c = input !== null && typeof input === "object" ? (input as { command?: unknown }).command : undefined;
  return typeof c === "string" && c.startsWith(NO_INPUT) ? { ...(input as object), command: c.slice(NO_INPUT.length) } : input;
}

export interface HeldCommand {
  taskId: string;
  input: { command: string; folder?: string; why?: string };
}
const saidFor = (input: unknown): string => {
  const d = input !== null && typeof input === "object" ? (input as { description?: unknown }).description : undefined;
  return typeof d === "string" ? d.trim().slice(0, 300) : "";
};
/** Why this command does not run now, or null when it may. `held`: a person is asked, and this is the request. */
export async function commandStop(
  invoke: Invoke,
  seed: Parameters<Invoke>[2],
  tool: string | undefined,
  given: unknown,
  folder: unknown,
): Promise<{ block: string; held?: HeldCommand } | null> {
  const command = commandIn(tool, given);
  if (command === null) return null;
  if (command === undefined) return { block: UNREAD };
  // the engine's own one line about the command (Claude Code's `description`): the agent's claim, shown as "<agent> says" under Vyre's own sentence and never in place of the command
  const why = saidFor(given);
  const input = { command, ...(typeof folder === "string" && folder !== "" ? { folder } : {}), ...(why ? { why } : {}) };
  const waits = (taskId: string): { block: string; held: HeldCommand } => ({ block: `${WAITS_FOR_YES} After a yes, run the same command again.`, held: { taskId, input } });
  try {
    const out = await invoke("terminal.command.check", input, seed);
    if (out.status === "held") return waits(out.taskId);
    return out.status === "ok" ? null : { block: UNCHECKED };
  } catch (e) {
    if (!(e instanceof HostError)) return { block: UNCHECKED };
    const of = e.error.details as { cap?: unknown; taskId?: unknown } | undefined;
    if (of?.cap === COMMAND_CAP && typeof of.taskId === "string") return waits(of.taskId);
    return { block: e.error.code.startsWith("permission.") ? `${e.error.message} ${GO_ON}` : UNCHECKED };
  }
}
