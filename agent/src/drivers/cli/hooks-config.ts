// The hooks config a CLI engine is handed (lane l-hooks), so its own built-in tools and subagents pass through Vyre's hooks like every other model's. Each hook is the vyre-hook shim of the MCP bridge
// (modules/engine/mcp-bridge.ts): `<node> <shim> <socket> hook <Event>`. Vyre's own tools are asked by the tool session already, so only PreToolUse, PostToolUse and the subagent events are reported
// here, and the shim lets mcp__vyre__* calls go by. Claude Code and Grok read the same shape.
//   Claude Code  `--settings <json>`: CHECKED, listed in `claude --help` (2.1.x).
//   Grok         `$HOME/.grok/hooks/*.json` and `<project>/.grok/hooks/*.json`, same shape (Grok Build 1.0.70 docs, in its binary). A headless `-p` run trusts your own hooks, not the project's: NOT proven on a real run.
//   Codex        `-c hooks.<Event>=...` in its start, trusted by hash. CHECKED with the real 0.180.0: Vyre's checks run, a hook lying in the work folder does not, a person's own settings cannot
//                switch ours off (`--enable hooks`, enabled=true), and `|| exit 2` makes a check that cannot start stop the call (Codex lets any other failure go by).
import { createHash } from "node:crypto";
import path from "node:path";
import type { CliId } from "./types.ts";

export interface Stdio {
  command: string;
  args: readonly string[];
}
const EVENTS = ["PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop"] as const;
const TIMEOUT = 55;

const q = (s: string): string => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;
/** A Codex command is typed into while it runs, and no check sees what is typed. So each one starts by closing its input. */
export const NO_INPUT = "exec </dev/null\n";
const posix = (s: Stdio): boolean => s.command.startsWith("/");
/** The command a CLI runs for one event. A check before a call that cannot even start stops the call. */
export const shimCommand = (s: Stdio, event: string, noInput = false, quote = q): string =>
  `${[s.command, ...s.args].map(quote).join(" ")} hook ${event}${noInput ? " noinput" : ""}${event === "PreToolUse" ? " || exit 2" : ""}`;

export interface HooksJson {
  hooks: Record<string, Array<{ hooks: Array<{ type: "command"; command: string; timeout: number }> }>>;
}
export function hooksJson(s: Stdio): HooksJson {
  return {
    hooks: Object.fromEntries(
      EVENTS.map((e) => [e, [{ hooks: [{ type: "command" as const, command: shimCommand(s, e), timeout: TIMEOUT }] }]]),
    ),
  };
}
/**
 * What every Claude Code start gets as `--settings`. Claude removes its own saved chats after 30 days, and a Vyre chat lives longer: so its clean-up is off (100 years; it refuses 0). CHECKED with the
 * real 2.1.358: a 60 days old file went without this and stayed with it. Vyre removes the files of a chat that is gone itself (modules/engine/keep-sessions.ts).
 * showThinkingSummaries asks for the short summary of each bit of thinking, which the newest models otherwise leave out. A Claude that does not know the key passes over it.
 * disableSkillShellExecution: a skill's text can hold commands that Claude runs as it opens the skill, before any check of ours. CHECKED with 2.1.358: with this they do not run.
 */
export const claudeSettings = (s?: Stdio | null): string =>
  JSON.stringify({ cleanupPeriodDays: 36_500, showThinkingSummaries: true, disableSkillShellExecution: true, ...(s ? hooksJson(s) : {}) });

const snake: Record<string, string> = {
  PreToolUse: "pre_tool_use",
  PostToolUse: "post_tool_use",
  SubagentStart: "subagent_start",
  SubagentStop: "subagent_stop",
};
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
/** What Codex records as trusted for one hook of ours. */
export function codexHash(event: string, command: string, timeout: number = TIMEOUT): string {
  return `sha256:${createHash("sha256")
    .update(canon({ event_name: snake[event] ?? event, hooks: [{ async: false, command, timeout, type: "command" }] }))
    .digest("hex")}`;
}
/** Vyre's checks as Codex start settings. On Windows Codex runs them with cmd, which takes a path as it is; its commands there run in PowerShell, so their input is not closed. */
export function codexHooks(s: Stdio): string[] {
  const own = EVENTS.map((event) => ({
    event,
    command: posix(s) ? shimCommand(s, event, event === "PreToolUse") : shimCommand(s, event, false, (w) => `"${w}"`),
  }));
  const from = posix(s) ? "/<session-flags>/config.toml" : "C:\\<session-flags>\\config.toml";
  const state = own.map(
    (h) => `${JSON.stringify(`${from}:${snake[h.event]}:0:0`)}={trusted_hash=${JSON.stringify(codexHash(h.event, h.command))},enabled=true}`,
  );
  return [
    "--enable",
    "hooks",
    ...own.flatMap((h) => ["-c", `hooks.${h.event}=[{hooks=[{type="command",command=${JSON.stringify(h.command)},timeout=${TIMEOUT}}]}]`]),
    "-c",
    `hooks.state={${state.join(",")}}`,
  ];
}
/** The files to write before the engine starts (absolute path to text). Claude Code and Codex need none: theirs is in their start. */
export function hookFiles(
  engine: CliId,
  o: { workFolder: string | null; stdio?: Stdio; home?: string },
): Record<string, string> {
  if (!o.stdio || o.workFolder === null) return {};
  const text = `${JSON.stringify(hooksJson(o.stdio), null, 2)}\n`;
  if (engine === "grok")
    return {
      [path.join(o.workFolder, ".grok", "hooks", "vyre.json")]: text,
      ...(o.home ? { [path.join(o.home, ".grok", "hooks", "vyre.json")]: text } : {}),
    };
  return {};
}
