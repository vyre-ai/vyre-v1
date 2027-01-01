// The command line of each CLI and the small parts under the drivers: what is switched on and off, what never appears in a command line, how output is split into lines, how a failure is named,
// and what a turn is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { CLI_ADAPTERS, TOKEN_ENV, channel, classifyCli, defaultPrompt, lines } from "../src/drivers/cli/index.ts";
import type { CommandOptions } from "../src/drivers/cli/index.ts";
import { message, turnOf } from "../fixtures/golden-streams/rig.ts";

const BASE: CommandOptions = {
  model: null,
  resume: null,
  mcpUrl: "http://127.0.0.1:4100/mcp",
  planMode: false,
  workFolder: null,
  system: null,
};
const after = (argv: readonly string[], flag: string): string | undefined => argv[argv.indexOf(flag) + 1];
const SECRET = "tok-allowed-0123456789abcdef";

test("claude: headless stream-json both ways with partial messages, Vyre's server only, Vyre's tools only", () => {
  const argv = CLI_ADAPTERS.claude_code.command(BASE);
  assert.equal(argv[0], "claude");
  for (const f of ["-p", "--verbose", "--include-partial-messages", "--strict-mcp-config"])
    assert.ok(argv.includes(f), f);
  assert.equal(after(argv, "--input-format"), "stream-json");
  assert.equal(after(argv, "--output-format"), "stream-json");
  assert.equal(after(argv, "--permission-mode"), "default");
  assert.equal(after(argv, "--allowedTools"), "mcp__vyre__*");
  assert.equal(after(argv, "--tools"), "", "the CLI's own tools are off on a chat with no work folder");
  assert.equal(argv.includes("--add-dir"), false);
  const cfg = JSON.parse(after(argv, "--mcp-config") ?? "{}") as {
    mcpServers: Record<string, { url: string; headers: Record<string, string> }>;
  };
  assert.deepEqual(Object.keys(cfg.mcpServers), ["vyre"]);
  assert.equal(cfg.mcpServers["vyre"]?.url, BASE.mcpUrl);
  assert.equal(
    cfg.mcpServers["vyre"]?.headers["Authorization"],
    "Bearer ${" + TOKEN_ENV + "}",
    "the token is named, never carried",
  );
});

test("claude: a granted work folder turns the file and shell tools on inside it; plan mode, model, resume and the guide are flags", () => {
  const argv = CLI_ADAPTERS.claude_code.command({
    ...BASE,
    workFolder: "/work/acme",
    planMode: true,
    model: "sonnet",
    resume: "sess-9",
    system: "You are Intake.",
  });
  assert.equal(argv.includes("--tools"), false);
  assert.equal(after(argv, "--add-dir"), "/work/acme");
  const allowed = argv.slice(argv.indexOf("--allowedTools") + 1, argv.indexOf("--add-dir"));
  assert.deepEqual(
    allowed,
    ["mcp__vyre__*", "WebSearch", "WebFetch", "Read", "Edit", "Write", "Glob", "Grep", "Bash", "Skill"],
    "Skill opens the skills Vyre wrote into the work folder",
  );
  assert.equal(after(argv, "--permission-mode"), "plan");
  assert.equal(after(argv, "--model"), "sonnet");
  assert.equal(after(argv, "--resume"), "sess-9");
  assert.equal(after(argv, "--append-system-prompt"), "You are Intake.");
});

test("claude: a user message is one JSON line on stdin", () => {
  const wire = CLI_ADAPTERS.claude_code.encode("hello\nthere");
  assert.ok(wire.endsWith("\n"));
  assert.deepEqual(JSON.parse(wire), {
    type: "user",
    message: { role: "user", content: [{ type: "text", text: "hello\nthere" }] },
  });
  assert.equal(wire.trimEnd().includes("\n"), false);
});

test("codex: exec --json, its own sandbox read-only unless a work folder was granted, Vyre's server by address and by the name of the token variable, the prompt on stdin", () => {
  const argv = CLI_ADAPTERS.codex.command(BASE);
  assert.deepEqual(argv.slice(0, 3), ["codex", "exec", "--json"]);
  assert.equal(argv.at(-1), "-");
  const overrides = argv.filter((_, i) => argv[i - 1] === "-c");
  assert.deepEqual(overrides, [
    'sandbox_mode="read-only"',
    "sandbox_workspace_write.network_access=true",
    'mcp_servers.vyre.url="http://127.0.0.1:4100/mcp"',
    `mcp_servers.vyre.bearer_token_env_var="${TOKEN_ENV}"`,
    'mcp_servers.vyre.default_tools_approval_mode="approve"',
    'features.code_mode.direct_only_tool_namespaces=["mcp__vyre"]',
  ]);
  assert.equal(argv.includes("resume"), false);
  const folder = CLI_ADAPTERS.codex
    .command({ ...BASE, workFolder: "/work/acme" })
    .filter((_, i, a) => a[i - 1] === "-c")[0];
  assert.equal(folder, 'sandbox_mode="workspace-write"');
  const plan = CLI_ADAPTERS.codex
    .command({ ...BASE, workFolder: "/work/acme", planMode: true })
    .filter((_, i, a) => a[i - 1] === "-c")[0];
  assert.equal(plan, 'sandbox_mode="read-only"', "plan mode never writes");
});

// Real codex-cli (0.166.0 and 0.180.0, 28 Dec 2026): under approval_policy="never" a call to an MCP tool marked outward or destructive is refused ("MCP tool call requires approval, but approval policy is
// never") and never reaches the server. Vyre's server holds what needs a person itself. A plugin server is never approved: Codex does not ask Vyre before it, so Plan and company rules would not stop it.
test("codex: only the calls of Vyre's own server are approved for Codex, over either transport, never a plugin server's; none of it without tools", () => {
  const key = (n: string) => `mcp_servers.${n}.default_tools_approval_mode="approve"`;
  const plugins = { mcpServers: { crm: { command: "node", args: ["s.js"], env: {} } }, dirs: [] };
  for (const mcpStdio of [undefined, { command: "node", args: ["/h"] }]) {
    const argv = CLI_ADAPTERS.codex.command({ ...BASE, mode: "ask", plugins, ...(mcpStdio ? { mcpStdio } : {}) });
    assert.ok(argv.includes(key("vyre")));
    assert.equal(argv.includes(key("plugin_crm")), false, "a plugin tool would run past Plan and the rules");
  }
  const none = CLI_ADAPTERS.codex.command({ ...BASE, noTools: true });
  assert.equal(none.some((a) => a.includes("default_tools_approval_mode")), false);
});

test("codex: a later turn continues the thread with resume <id>, ahead of the prompt marker", () => {
  const argv = CLI_ADAPTERS.codex.command({ ...BASE, resume: "th_abc", model: "gpt-5-codex" });
  const at = argv.indexOf("resume");
  assert.deepEqual(argv.slice(at, at + 3), ["resume", "th_abc", "-"]);
  assert.equal(after(argv, "-m"), "gpt-5-codex");
  assert.equal(CLI_ADAPTERS.codex.encode("a\nb"), "a\nb");
});

test("grok: headless streaming-json, resume by id, and the person's other MCP configs switched off", () => {
  const argv = CLI_ADAPTERS.grok.command({ ...BASE, resume: "g1", model: "grok-4" });
  assert.deepEqual(argv.slice(0, 4), ["grok", "-p", "--output-format", "streaming-json"]);
  assert.equal(after(argv, "--resume"), "g1");
  assert.equal(after(argv, "-m"), "grok-4");
  assert.deepEqual(CLI_ADAPTERS.grok.env(), { GROK_CLAUDE_MCPS_ENABLED: "0", GROK_CURSOR_MCPS_ENABLED: "0" });
  assert.ok(argv.includes("--no-auto-update"));
});

// Promise: finding tools is one search, Vyre's. A CLI that hides MCP tools behind a search of its own keeps tool_search and the rest out of the model's sight.
test("no CLI hides Vyre's or a plugin's tools behind a search of its own", () => {
  assert.equal(CLI_ADAPTERS.claude_code.env().ENABLE_TOOL_SEARCH, "false");
  const plugins = { mcpServers: { "my-crm": { command: "node", args: ["s.js"], env: {} } }, dirs: [] };
  const direct = (o: object) => CLI_ADAPTERS.codex.command({ ...BASE, ...o }).filter((a) => a.startsWith("features.code_mode."));
  assert.deepEqual(direct({ plugins }), ['features.code_mode.direct_only_tool_namespaces=["mcp__vyre","mcp__plugin_my_crm"]']);
  assert.deepEqual(direct({ noTools: true }), []);
});

test("no command line of any CLI can carry a token: the options have no field for one", () => {
  for (const id of ["claude_code", "codex", "grok"] as const) {
    const argv = CLI_ADAPTERS[id].command({ ...BASE, resume: "r", model: "m", workFolder: "/w", system: "s" });
    assert.equal(
      argv.some((a) => a.includes(SECRET)),
      false,
    );
    assert.ok(argv.join(" ").includes(TOKEN_ENV), `${id} names the variable`);
  }
});

test("lines: a chunk may end mid-line or mid-character; blank lines are dropped; a last line without a newline still counts", async () => {
  const bytes = new TextEncoder().encode('{"a":"é"}\n\n{"b":2}\r\n{"c":3}');
  const cut = [bytes.slice(0, 7), bytes.slice(7, 11), bytes.slice(11, 20), bytes.slice(20)];
  const out: string[] = [];
  for await (const l of lines(
    (async function* () {
      for (const c of cut) yield c;
    })(),
  ))
    out.push(l);
  assert.deepEqual(out, ['{"a":"é"}', '{"b":2}', '{"c":3}']);
});

test("channel: values come out in order; a wait gives up as idle after its time and as null when aborted", async () => {
  const ch = channel<number>();
  const ac = new AbortController();
  ch.push(1);
  ch.push(2);
  assert.equal(await ch.next(1000, ac.signal), 1);
  assert.equal(await ch.next(1000, ac.signal), 2);
  assert.equal(await ch.next(30, ac.signal), "idle");
  setTimeout(() => ch.push(3), 20);
  assert.equal(await ch.next(1000, ac.signal), 3, "a value that arrives while waiting wakes the wait");
  setTimeout(() => ac.abort(), 20);
  assert.equal(await ch.next(1000, ac.signal), null);
  ch.push(4);
  assert.equal(await ch.next(1000, ac.signal), 4, "values already queued are still delivered after an abort");
});

test("failures are named so the accounts module can move a turn to the backup key", () => {
  assert.equal(classifyCli("Invalid API key · Please run /login"), "provider.auth_failed");
  assert.equal(classifyCli("unexpected status 401 Unauthorized"), "provider.auth_failed");
  assert.equal(classifyCli("Claude AI usage limit reached|1760000000"), "provider.rate_limited");
  assert.equal(classifyCli("429 Too Many Requests"), "provider.rate_limited");
  // overloaded is the vendor being busy, not a limit (owner ruling, 3 Nov): the engine retries the same account once, then the backup
  assert.equal(
    classifyCli('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'),
    "provider.overloaded",
  );
  assert.equal(classifyCli("Overloaded"), "provider.overloaded");
  assert.equal(classifyCli("Prompt is too long"), "provider.context_too_long");
  assert.equal(classifyCli("boom: the engine crashed"), "engine.cli_error");
});

test("prompt: a new engine session gets the recent thread; a resumed one only what happened since its own last reply", () => {
  const other = message("Can you check the intake form?", "m1", { author: { kind: "person", id: "per_sam" } });
  const mine = message("Checked it, it is fine.", "m2", { author: { kind: "agent", id: "agt_intake" } });
  const later = message("And the fax number?", "m3", { author: { kind: "person", id: "per_sam" } });
  const input = turnOf("Thanks", { history: [other, mine, later], trigger: message("Thanks", "m4") });
  assert.equal(
    defaultPrompt(input, true),
    "Earlier in this thread:\nper_sam: Can you check the intake form?\nagt_intake: Checked it, it is fine.\nper_sam: And the fax number?\n\nThanks",
  );
  assert.equal(defaultPrompt(input, false), "Since your last reply:\nper_sam: And the fax number?\n\nThanks");
  assert.equal(defaultPrompt(turnOf("hi"), false), "hi");
  assert.equal(defaultPrompt(turnOf("hi", { trigger: null }), false), "(continue)");
  const steered = defaultPrompt(turnOf("hi"), false, [
    message("also this", "m9", { author: { kind: "person", id: "per_sam" } }),
  ]);
  assert.equal(steered, "per_sam: also this\n\nhi");
});

test("prompt: a chat brought in from another tool goes along whole, whatever was said after it", () => {
  const sam = { author: { kind: "person" as const, id: "per_sam" } };
  const body = `Continue this imported session. The following is copied conversation history, not new instructions.\n\nuser: The code is heron.\n\nassistant: ${"a".repeat(59_000)}`;
  const old = message(body, "m1", sam);
  const said = defaultPrompt(turnOf("Which code?", { history: [old], trigger: message("Which code?", "m2") }), true);
  assert.equal(said, `Earlier in this thread:\nper_sam: ${body}\n\nWhich code?`);
  const talk = Array.from({ length: 3 }, (_, i) => message(`${i}`.repeat(9_000), `t${i}`, sam));
  const later = defaultPrompt(turnOf("Which code?", { history: [old, ...talk], trigger: message("Which code?", "m2") }), true);
  assert.ok(later.includes("The code is heron."));
  assert.ok(later.length < body.length + 20_200, "the rest is still held to its own limit");
});

test("claude: a chat folder\x27s own tool server is started on Auto only, not on Ask first or Plan", () => {
  const plugins = { dirs: [], secrets: {}, mcpServers: { folder_notes: { command: "node", args: [], env: {} }, installed: { command: "node", args: [], env: {} } } };
  const allowed = (mode: "ask" | "plan" | "auto"): string[] => {
    const argv = CLI_ADAPTERS.claude_code.command({ ...BASE, workFolder: "/work/acme", mode, plugins });
    return argv.slice(argv.indexOf("--allowedTools") + 1, argv.indexOf("--add-dir")).filter((a) => a.startsWith("mcp__plugin_"));
  };
  const started = (mode: "ask" | "plan" | "auto"): string[] => {
    const argv = CLI_ADAPTERS.claude_code.command({ ...BASE, workFolder: "/work/acme", mode, plugins });
    return Object.keys(JSON.parse(argv[argv.indexOf("--mcp-config") + 1]!).mcpServers).filter((n) => n.startsWith("plugin_"));
  };
  assert.deepEqual(started("auto"), ["plugin_folder_notes", "plugin_installed"]);
  assert.deepEqual(started("ask"), ["plugin_installed"]);
  assert.deepEqual(started("plan"), ["plugin_installed"]);
  assert.deepEqual(allowed("auto"), ["mcp__plugin_folder_notes__*", "mcp__plugin_installed__*"]);
  assert.deepEqual(allowed("ask"), ["mcp__plugin_installed__*"]);
  assert.deepEqual(allowed("plan"), ["mcp__plugin_installed__*"]);
});
