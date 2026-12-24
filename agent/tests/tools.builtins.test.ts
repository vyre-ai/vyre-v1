// A CLI engine's own terminal, files and web under the agent's "may not use" and "only these": switched off as the engine starts.
import test from "node:test";
import assert from "node:assert/strict";
import { builtinRefused, builtinsOff } from "../src/tools/builtins.ts";
import { claudeCode } from "../src/drivers/cli/claude.ts";
import { codex } from "../src/drivers/cli/codex.ts";
import { grok } from "../src/drivers/cli/grok.ts";
import type { CommandOptions } from "../src/drivers/cli/types.ts";

const options = (over: Partial<CommandOptions> = {}): CommandOptions => ({
  model: null,
  resume: null,
  mcpUrl: "http://127.0.0.1:1/mcp",
  planMode: false,
  mode: "auto",
  workFolder: "/work",
  system: null,
  ...over,
});
const after = (argv: string[], flag: string): string[] => {
  const at = argv.indexOf(flag);
  if (at < 0) return [];
  const end = argv.findIndex((a, i) => i > at && a.startsWith("--"));
  return argv.slice(at + 1, end < 0 ? undefined : end);
};

test("what the lists take away from an engine's own tools", () => {
  assert.deepEqual(builtinsOff(undefined), []);
  assert.deepEqual(builtinsOff({ deny: ["records"] }), []);
  assert.deepEqual(builtinsOff({ deny: ["terminal"] }), ["shell"]);
  assert.deepEqual(builtinsOff({ deny: ["files_write", "web"] }), ["write", "web_search", "web_fetch"]);
  assert.deepEqual(builtinsOff({ allow: ["records"] }), ["shell", "read", "write", "web_search", "web_fetch"]);
  assert.deepEqual(builtinsOff({ allow: ["files", "web_search"] }), ["shell", "web_fetch"]);
  assert.ok(builtinRefused("Bash", ["shell"]) && builtinRefused("run_terminal_cmd", ["shell"]));
  assert.ok(builtinRefused("PowerShell", ["shell"]), "Claude Code's second terminal, on Windows");
  assert.ok(!builtinRefused("Read", ["shell"]) && !builtinRefused("mcp__vyre__records_query", ["shell", "read"]));
});

test("Claude Code starts without the tools the agent may not use", () => {
  const argv = claudeCode.command(options({ builtinsOff: ["shell", "web_fetch"] }));
  assert.deepEqual(after(argv, "--disallowedTools"), ["Bash", "PowerShell", "BashOutput", "KillShell", "Monitor", "WebFetch"]);
  assert.ok(!claudeCode.command(options()).includes("--disallowedTools"));
});

test("Grok starts without them", () => {
  const argv = grok.command(options({ builtinsOff: ["shell", "web_search", "web_fetch"] }));
  assert.deepEqual(after(argv, "--disallowed-tools"), ["run_terminal_cmd,web_search,web_fetch"]);
  assert.ok(argv.includes("--disable-web-search"));
});

test("Codex starts with no shell, no web search and nothing writable, as the lists say", () => {
  const argv = codex.command(options({ builtinsOff: ["shell", "write", "web_search"] })).join(" ");
  assert.match(argv, /--disable shell_tool --disable unified_exec/);
  assert.match(argv, /web_search="disabled"/);
  assert.match(argv, /sandbox_mode="read-only"/);
  assert.match(codex.command(options()).join(" "), /sandbox_mode="workspace-write"/);
});
