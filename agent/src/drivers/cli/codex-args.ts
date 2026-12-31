// Codex's command line pieces that do not depend on a turn's MCP servers: the sandbox of a chat mode, the leanest call, and the effort key. Used by codex.ts.
import type { Effort } from "../../turn-engine/types.ts";
import type { CommandOptions } from "./types.ts";

/**
 * The chat mode as Codex's own settings. CHECKED against codex-cli 0.164 (`codex exec --help`, `codex --help`): `-s/--sandbox` takes read-only, workspace-write, danger-full-access; the approval policy is
 * `-a/--ask-for-approval` (on-request, never) but only on the interactive command, so `exec` takes it as the config key `approval_policy` through `-c`, the way the sandbox already is. A headless run cannot
 * stop and ask, so Ask first and Plan both run read-only (the model describes a change and the person says yes in the chat, or picks Auto); Auto runs workspace-write when a work folder was granted.
 * Codex has no plan mode in `exec`: Plan is read-only plus the plan instruction the engine puts in the turn context, and Vyre's own tools refuse writes in plan mode on the MCP side.
 * Nothing here is ever danger-full-access or --dangerously-bypass-approvals-and-sandbox. The one place that says it is Vyre's own sandbox wrapper (modules/engine/sandbox.ts codexInWall), and only where Codex's
 * sandbox cannot start inside Vyre's (a Mac, Linux as root): the run is then still entirely inside Vyre's wall.
 */
export function codexSandbox(
  o: Pick<CommandOptions, "mode" | "planMode" | "workFolder" | "noTools">,
): "workspace-write" | "read-only" {
  const mode = o.mode ?? (o.planMode ? "plan" : "auto"); // no mode: the older rule, writable inside a granted folder unless plan mode
  return o.workFolder !== null && (mode === "auto" || mode === "never") && o.noTools !== true ? "workspace-write" : "read-only";
}
/**
 * The leanest Codex call (a memory learning pass): ephemeral, no user config, rules, AGENTS.md, environment, permission, app, collaboration or skill text, no shell, web search, agents, question tool,
 * clock, goals, images, apps, plugins or hooks, and `instructions` replacing Codex's own instructions. CHECKED against codex-cli 0.180.0 with a recording endpoint, besides our instructions and
 * message: about 1,100 characters on gpt-5.5; about 10,000 (some 3,000 tokens) on the models Codex runs in code mode (all the others), which keep `exec`, `wait` and a message tool that no
 * switch removes. `base_instructions` is ignored and `model_instructions_file` needs a real file, so the instructions go in through `instructions`.
 */
export function codexLean(o: Pick<CommandOptions, "model" | "system">): string[] {
  const toml = (v: string): string => JSON.stringify(v);
  const off = [
    "shell_tool",
    "unified_exec",
    "multi_agent",
    "goals",
    "view_image",
    "apps",
    "plugins",
    "skill_search",
    "image_generation",
    "hooks",
    "shell_snapshot",
    "sleep_tool",
  ];
  return [
    "codex",
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "-c",
    `sandbox_mode=${toml("read-only")}`,
    "-c",
    `approval_policy=${toml("never")}`,
    "-c",
    `instructions=${toml(o.system ?? "")}`,
    "-c",
    "include_environment_context=false",
    "-c",
    "include_permissions_instructions=false",
    "-c",
    "include_apps_instructions=false",
    "-c",
    "include_collaboration_mode_instructions=false",
    "-c",
    "agents.enabled=false",
    "-c",
    "tools.experimental_request_user_input.enabled=false",
    "-c",
    "project_doc_max_bytes=0",
    "-c",
    `web_search=${toml("disabled")}`,
    "-c",
    "skills.include_instructions=false",
    "-c",
    "skills.bundled.enabled=false",
    "-c",
    `model_reasoning_effort=${toml("low")}`,
    ...off.flatMap((f) => ["--disable", f]),
    ...(o.model !== null ? ["-m", o.model] : []),
    "-",
  ];
}

/** `model_reasoning_effort` is the config key Codex itself writes (low, medium, high are the values its config files show); max is high, as xhigh is not proven on every account. */
export const codexEffort = (e: Effort | null | undefined): string | null =>
  e === undefined || e === null ? null : e === "max" ? "high" : e;

/** One tool search, Vyre's: these MCP servers' tools go to the model as they are. Codex otherwise hides them behind its own search (gpt-5.5) or its code mode's ALL_TOOLS list (gpt-6). CHECKED with 0.180.0 and a recording endpoint. */
export function codexDirectTools(servers: string[]): string[] {
  // Codex names a server's tool space mcp__<name> with every other character turned into "_"
  const spaces = servers.map((s) => `mcp__${s.replace(/[^A-Za-z0-9_]/g, "_")}`);
  return spaces.length ? ["-c", `features.code_mode.direct_only_tool_namespaces=${JSON.stringify(spaces)}`] : [];
}
