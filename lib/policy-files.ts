// The files that carry an agent's permissions: what the agent loader and the engine read for tools, MCP servers, Vault key names, limits, approvals, account policy and handoffs.
// Read from the loader on 18 Dec 2026:
//   agent.toml  modules/agents/projections.ts (parseToml, the configuration an agent.toml describes) is the only reader of tools, vault, limits, approvals, account_policy and handoffs.
//   .mcp.json   modules/agents/handlers/skill-scopes.ts (skillServers) starts the MCP servers a skill's files bring, in a chat with the agent: a command to run and the keys it wants.
// A skill's .mcp.json is read from the skill's own files, which only skills.save, skills.add, skills.mine.add and skills.mine.set write (all held when a .mcp.json, a link or a key setup comes with them). A
// Files folder, synced or mounted, is not a skill folder: a .mcp.json that a mount or a sync brings into Files is a plain file until a skill is made from it, and that goes through those four.
// AGENT.md, VYRE.md and routine prompt files are text for the prompt (lint reads Override lines to warn, nothing enforces them). A plugin's allowed-tools, hooks.json and marketplace files are read
// only when plugins.install or plugins.marketplace.add, both authority, imports them. test/policy-files.test.ts fails when a new config file name appears in the loader's folders, so a new policy
// file cannot slip past the input conditions in host/src/daemon/authority-whens.ts, which all name this one list.
export const POLICY_FILES: readonly string[] = ["agent.toml", ".mcp.json"];

/** The last part of a path, lower case. */
const baseName = (p: string): string => p.trim().toLowerCase().split("/").pop() ?? "";

export const isPolicyFile = (name: unknown): boolean => typeof name === "string" && POLICY_FILES.includes(baseName(name));

/** A skill's own file: in an agent's folder, writing one adds a skill. */
export const isSkillFile = (name: unknown): boolean => typeof name === "string" && baseName(name) === "skill.md";

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});
/** Does this skill call bring a tool server, or files nobody has seen yet? A plain label (upload, plugin:name, kit:key) brings nothing; a folder or a link is a place whose files are not known here. */
export function skillBringsServers(input: unknown): boolean {
  const i = obj(input);
  if (i.source !== undefined && (typeof i.source !== "string" || i.source.includes("://"))) return true;
  const names = Array.isArray(i.files) ? i.files.map((x) => obj(x).path ?? obj(x).name) : Object.keys(obj(i.files));
  return names.some(isPolicyFile) || Object.keys(obj(i.setup)).length > 0;
}

/**
 * The capabilities whose job is an agent's settings: the only ones whose own call to Files may write a policy file without a person's yes on that write. Each has its own hold at the door (authority, scope
 * agents) and calls Files as part of the change the person released, or a rule, or the setup grant, cleared. Any other capability that reaches a policy file through Files is refused at the write unless
 * ctx.approvedBy is set, however its own gate was cleared. agents.suggestion.accept and the routine capabilities are not here: they write AGENT.md and routine prompts, which are not policy files.
 */
export const SETTINGS_WRITERS: readonly string[] = [
  "agents.create",
  "agents.update",
  "agents.role_line.set",
  "agents.restore_version",
  "agents.template.apply",
];
export const isSettingsWriter = (cap: unknown): boolean => typeof cap === "string" && SETTINGS_WRITERS.includes(cap);
