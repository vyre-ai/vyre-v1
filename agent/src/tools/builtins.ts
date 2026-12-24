// A CLI engine brings tools of its own (terminal, files, web). They are not Vyre calls, so an agent's "may not use" and "only these" reach them here: what is off is switched off as the engine starts
// (drivers/cli), and refused at the engine's own pre-tool hook when the setting changes in a chat already open (mcp/server.ts).
import { agentAllows } from "./access.ts";
import type { AgentRules, ToolDef } from "./types.ts";

export type Builtin = "shell" | "read" | "write" | "web_search" | "web_fetch";

/** The Vyre tool, or toolset, a person names in the lists to mean each one. */
const MEANS: Readonly<Record<Builtin, { name: string; toolset: string }>> = {
  shell: { name: "terminal_run", toolset: "terminal" },
  read: { name: "files_read", toolset: "files" },
  write: { name: "files_write", toolset: "files" },
  web_search: { name: "web_search", toolset: "web" },
  web_fetch: { name: "web_fetch", toolset: "web" },
};

/** What Claude Code and Grok call their own tools, as a command flag takes them and as their hook reports them. */
const NAMES: Readonly<Record<"claude_code" | "grok", Readonly<Record<Builtin, readonly string[]>>>> = {
  claude_code: {
    shell: ["Bash", "PowerShell", "BashOutput", "KillShell", "Monitor"],
    read: ["Read", "Glob", "Grep", "LS", "NotebookRead"],
    write: ["Edit", "Write", "NotebookEdit", "MultiEdit"],
    web_search: ["WebSearch"],
    web_fetch: ["WebFetch"],
  },
  grok: {
    shell: ["run_terminal_cmd"],
    read: ["read_file", "list_dir", "grep_search"],
    write: ["search_replace", "write"],
    web_search: ["web_search"],
    web_fetch: ["web_fetch"],
  },
};

const ALL = Object.keys(MEANS) as Builtin[];

export const builtinsOff = (rules: AgentRules | undefined): Builtin[] =>
  ALL.filter((b) => !agentAllows(rules, MEANS[b] as ToolDef));

export const builtinNames = (engine: "claude_code" | "grok", off: readonly Builtin[]): string[] =>
  off.flatMap((b) => NAMES[engine][b]);

/** Is this hook-reported tool one that is off? */
export const builtinRefused = (tool: string, off: readonly Builtin[]): boolean =>
  off.some((b) => NAMES.claude_code[b].includes(tool) || NAMES.grok[b].includes(tool));

/** Every name and toolset a list can use to mean an engine's own tool, and the word to offer for a name an engine calls it by ("Bash" is "terminal"). */
export const BUILTIN_WORDS: readonly string[] = ALL.flatMap((b) => [MEANS[b].name, MEANS[b].toolset]);
export const builtinWord = (tool: string): string | undefined => {
  const low = tool.toLowerCase();
  const b = ALL.find((x) => [...NAMES.claude_code[x], ...NAMES.grok[x]].some((n) => n.toLowerCase() === low));
  return b === undefined ? undefined : MEANS[b].toolset;
};

/** What an engine's name for its own tool ("Bash") stands for in a list of forbidden tools: the whole terminal, or the one Vyre tool. */
export const builtinDenied = (tool: string): string | undefined => {
  const b = ALL.find((x) => [...NAMES.claude_code[x], ...NAMES.grok[x]].some((n) => n.toLowerCase() === tool));
  return b === undefined ? undefined : b === "shell" ? MEANS[b].toolset : MEANS[b].name;
};
