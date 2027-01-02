// A stand-in for the three CLIs, for the driver tests. The test launcher starts it in place of `claude`, `codex` or `grok` with the argv the driver built (program name first), so the driver is
// tested through a real process: stdin and stdout pipes, the environment, signals and exit codes are the real ones.
//
// What it does with its input (the first word of the prompt picks the scenario):
//   text            replays <program>-text.jsonl
//   nopartial       replays claude-nopartial.jsonl (a message without deltas)
//   tool [name]     calls a Vyre tool over MCP exactly as the CLI would (initialize, then tools/call, bearer token from the environment), then replays <program>-tool.jsonl when the call
//                   worked and <program>-tool-denied.jsonl when the MCP server refused it
//   authfail, maxturns, mcpfail   replay the matching failure stream
//   slow [ms]       waits, then replays text (a turn that takes a while)
//   command <ms>    (claude only) runs a command of its own that says nothing for that long, then replays text
//   hang            starts, says nothing more, never ends
//   die             writes to stderr and exits 3 with no result
//   bg <ms> <ms>... [noself] [lag <ms>] [tail <ms>]  (claude only) launches one background helper per number, each finishing that many ms later (task_started now, task_progress half way, task_notification at the end), says "I am waiting"
//                   and ends its turn. As the real engine does, it wakes itself when a helper ends and answers (a status line, or the last word when it was the last one); `noself` leaves that out, so the host must wake it
//                   `lag <ms>`: the engine takes that long (a model call) before it says anything in answer to a helper's end, and is busy with that turn meanwhile: a message written in the meantime is answered after it, as the
//                   real engine does. `tail <ms>`: its words are said at once and the end of that turn comes that long after.
//   /compact [keep] (claude only) compacts: a compact_boundary line with the tokens before and after, then an empty success result
//   pluginenv       starts each plugin MCP server the way the real CLI would (Claude Code: its own environment plus the server's env with ${NAME} expanded; Codex: a short default environment, the
//                   env table's plain values and the variables env_vars names) and answers with what each server printed: the environment the server process actually saw
//   skills          lists the skills where the CLI looks for its own (Claude Code the --plugin-dir named vyre, Codex .agents/skills of the work folder): name, description line, supporting files
//   anything else   answers with the prompt it was given
// A session id to resume that starts with "gone-" is one the CLI no longer has: it says so in the CLI's own words and exits 1 before reading anything. Claude Code (recorded on 2.1.358) says it in a result line with a list of errors and no result text; the others on stderr.
// Claude Code and Grok read their MCP server from --mcp-config (JSON, the token expanded from the environment); Codex from -c mcp_servers.vyre.* overrides.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const bin = path.basename(argv[0] ?? "");
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const resume =
  bin === "codex" ? (argv.includes("resume") ? argv[argv.indexOf("resume") + 1] : undefined) : flag("--resume");
const session = resume ?? `fake-${process.pid}`;
const out = (line) => process.stdout.write(`${line}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (argv.includes("--version")) {
  out(`${bin} fake 0.0.0`);
  process.exit(0);
}
if (resume !== undefined && resume.startsWith("gone-")) {
  const words = {
    claude: `No conversation found with session ID: ${resume}`,
    codex: `Error: No saved session found with ID ${resume}`,
    grok: "Error: Session does not exist",
  };
  if (bin === "claude")
    out(
      JSON.stringify({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        num_turns: 0,
        session_id: resume,
        startup_failure_reason: "resume_target_not_found",
        errors: [words.claude],
      }),
    );
  process.stderr.write(`${words[bin] ?? words.claude}\n`);
  process.exit(1);
}

function mcpTarget() {
  const token = process.env.VYRE_MCP_TOKEN ?? "";
  if (bin === "codex") {
    const overrides = argv.filter((_, i) => argv[i - 1] === "-c");
    const url = overrides.find((o) => o.startsWith("mcp_servers.vyre.url="));
    const env = overrides.find((o) => o.startsWith("mcp_servers.vyre.bearer_token_env_var="));
    if (!url) return null;
    return {
      url: JSON.parse(url.slice("mcp_servers.vyre.url=".length)),
      authorization: env ? `Bearer ${token}` : undefined,
    };
  }
  const raw = flag("--mcp-config");
  if (!raw) return null;
  const server = JSON.parse(raw).mcpServers.vyre;
  const header = String(server.headers?.Authorization ?? "")
    .split("${VYRE_MCP_TOKEN}")
    .join(token);
  return { url: server.url, authorization: header || undefined };
}

async function callTool(name) {
  const target = mcpTarget();
  if (!target) return { ok: false };
  const post = (body, extra = {}) =>
    fetch(target.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(target.authorization ? { authorization: target.authorization } : {}),
        ...extra,
      },
      body: JSON.stringify(body),
    });
  try {
    const init = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: bin, version: "0" } },
    });
    if (init.status !== 200) return { ok: false };
    const sid = init.headers.get("mcp-session-id");
    const extra = sid ? { "mcp-session-id": sid } : {};
    await post({ jsonrpc: "2.0", method: "notifications/initialized" }, extra);
    const res = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: {} } }, extra);
    const body = await res.json();
    return { ok: res.status === 200 && !body.error && body.result?.isError !== true };
  } catch {
    return { ok: false };
  }
}

function replay(name) {
  const file = path.join(here, `${bin}-${name}.jsonl`);
  for (const line of fs.readFileSync(file, "utf8").split("\n"))
    if (line.trim() !== "") out(line.split("{{SESSION}}").join(session));
}

function say(text) {
  if (bin === "codex") {
    out(JSON.stringify({ type: "thread.started", thread_id: session }));
    out(JSON.stringify({ type: "item.completed", item: { id: "item_0", type: "agent_message", text } }));
    out(
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }),
    );
    return;
  }
  out(
    JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: session,
      mcp_servers: [
        { name: "vyre", status: "connected" },
        ...(text === "folderdown" ? [{ name: "folder_notes", status: "failed" }] : []),
      ],
    }),
  );
  out(
    JSON.stringify({
      type: "assistant",
      message: {
        id: `m_${Date.now()}`,
        content: [{ type: "text", text }],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
      session_id: session,
    }),
  );
  out(
    JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: text,
      session_id: session,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  );
}

/** What the CLI finds of the plugins written for it: the commands and skills in each --plugin-dir (Claude Code), the skills under the work folder (Codex) and the MCP servers it was given. */
function pluginsSeen() {
  const seen = [];
  const ls = (d) => {
    try {
      return fs.readdirSync(d).sort();
    } catch {
      return [];
    }
  };
  if (bin === "codex") {
    for (const n of ls(path.join(process.cwd(), ".agents", "skills")))
      seen.push(
        `skill:${n}:${fs
          .readFileSync(path.join(process.cwd(), ".agents", "skills", n, "SKILL.md"), "utf8")
          .split("\n")
          .find((l) => l.startsWith("description:"))}`,
      );
    for (const o of argv.filter((_, i) => argv[i - 1] === "-c")) {
      const m = /^mcp_servers\.(plugin_[a-z0-9_]+)\.command=/.exec(o);
      if (m) seen.push(`mcp:${m[1]}`);
    }
  } else {
    argv.forEach((a, i) => {
      if (a !== "--plugin-dir") return;
      const dir = argv[i + 1];
      for (const c of ls(path.join(dir, "commands"))) seen.push(`command:${c.replace(/\.md$/, "")}`);
      for (const n of ls(path.join(dir, "skills")))
        seen.push(
          `skill:${n}:${fs
            .readFileSync(path.join(dir, "skills", n, "SKILL.md"), "utf8")
            .split("\n")
            .find((l) => l.startsWith("description:"))}`,
        );
    });
    const servers = JSON.parse(flag("--mcp-config") ?? "{}").mcpServers ?? {};
    for (const k of Object.keys(servers))
      if (k.startsWith("plugin_")) seen.push(`mcp:${k}:${JSON.stringify(servers[k].env)}`);
  }
  seen.push(`token:${process.env.VYRE_PLUGIN_1 ?? "none"}`);
  return seen.join("|");
}

/** Codex's default environment for an MCP server (its env policy keeps these from its own environment); every other variable must be named in env_vars. */
const CODEX_DEFAULT_ENV = ["HOME", "LOGNAME", "PATH", "SHELL", "USER", "LANG", "TERM", "TMPDIR", "TZ"];
function pluginServers() {
  if (bin === "codex") {
    const servers = {};
    for (const o of argv.filter((_, i) => argv[i - 1] === "-c")) {
      const m =
        /^mcp_servers\.(plugin_[A-Za-z0-9_-]+)\.(command|args|env_vars|env\.([A-Za-z_][A-Za-z0-9_]*))=(.*)$/s.exec(o);
      if (!m) continue;
      const s = (servers[m[1]] ??= { env: {}, envVars: [] });
      const v = JSON.parse(m[4]); // the driver writes TOML strings and arrays of strings, which read as JSON
      if (m[2] === "command") s.command = v;
      else if (m[2] === "args") s.args = v;
      else if (m[2] === "env_vars") s.envVars = v;
      else s.env[m[3]] = v;
    }
    return Object.entries(servers).map(([name, s]) => {
      const env = {};
      for (const k of [...CODEX_DEFAULT_ENV, ...s.envVars]) if (process.env[k] !== undefined) env[k] = process.env[k];
      return { name, command: s.command, args: s.args ?? [], env: { ...env, ...s.env } };
    });
  }
  const servers = JSON.parse(flag("--mcp-config") ?? "{}").mcpServers ?? {};
  const expand = (v) => String(v).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, k) => process.env[k] ?? "");
  return Object.entries(servers)
    .filter(([k]) => k.startsWith("plugin_"))
    .map(([name, s]) => ({
      name,
      command: s.command,
      args: s.args ?? [],
      env: { ...process.env, ...Object.fromEntries(Object.entries(s.env ?? {}).map(([k, v]) => [k, expand(v)])) },
    }));
}
function pluginEnv() {
  return pluginServers()
    .map((s) => {
      const r = spawnSync(s.command, s.args, { env: s.env, encoding: "utf8", timeout: 10_000 });
      return `${s.name}=${(r.stdout ?? "").trim() || `failed: ${(r.stderr ?? "").trim() || r.error?.message || r.status}`}`;
    })
    .join("|");
}
function skillsSeen() {
  const base = bin === "codex"
      ? path.join(process.cwd(), ".agents/skills")
      : path.join(process.argv.find((a, i) => process.argv[i - 1] === "--plugin-dir" && path.basename(a) === "vyre") ?? "/nowhere", "skills");
  const ls = (d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const walk = (d, rel = "") =>
    ls(d).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`]));
  return (
    ls(base)
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(base, e.name, "SKILL.md")))
      .map((e) => {
        const md = fs.readFileSync(path.join(base, e.name, "SKILL.md"), "utf8");
        return `${e.name}:${md.split("\n").find((l) => l.startsWith("description:")) ?? ""}:${walk(
          path.join(base, e.name),
        )
          .filter((f) => f !== "SKILL.md")
          .sort()
          .join(",")}`;
      })
      .sort()
      .join("|") || "none"
  );
}

let folding = false;
/** What the engine does in order: each message it was given, and a reply of its own that takes a while. */
let queue = Promise.resolve();
async function run(prompt) {
  const words = prompt.trim().split(/\s+/);
  switch (words[0]) {
    case "text":
      replay("text");
      break;
    case "bg": {
      // numbers after "lag" and "tail" are theirs, not helpers
      const named = new Set(
        ["lag", "tail"]
          .map((n) => words.indexOf(n))
          .filter((i) => i >= 0)
          .map((i) => i + 1),
      );
      const ms = words
        .map((w, k) => (k > 0 && /^\d+$/.test(w) && !named.has(k) ? Number(w) : null))
        .filter((n) => n !== null);
      const self = !words.includes("noself");
      const lag = words.includes("lag") ? Number(words[words.indexOf("lag") + 1] ?? 0) : 0;
      const tail = words.includes("tail") ? Number(words[words.indexOf("tail") + 1] ?? 0) : 0;
      const init = {
        type: "system",
        subtype: "init",
        session_id: session,
        mcp_servers: [{ name: "vyre", status: "connected" }],
      };
      out(JSON.stringify(init));
      const msg = (content) => ({
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          id: `m_${Date.now()}_${Math.random()}`,
          model: "claude-sonnet-5-5",
          content,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
        session_id: session,
      });
      out(
        JSON.stringify(
          msg(
            ms.map((_, i) => ({
              type: "tool_use",
              id: `toolu_bg${i + 1}`,
              name: "Agent",
              input: { description: `Helper ${i + 1}`, prompt: "go", run_in_background: true },
            })),
          ),
        ),
      );
      ms.forEach((_, i) =>
        out(
          JSON.stringify({
            type: "user",
            parent_tool_use_id: null,
            session_id: session,
            message: {
              content: [
                {
                  type: "tool_result",
                  tool_use_id: `toolu_bg${i + 1}`,
                  content: [
                    {
                      type: "text",
                      text: `Async agent launched successfully.\nagentId: ag_${i + 1} (internal ID - do not mention to user.)`,
                    },
                  ],
                },
              ],
            },
            tool_use_result: {
              isAsync: true,
              status: "async_launched",
              agentId: `ag_${i + 1}`,
              description: `Helper ${i + 1}`,
            },
          }),
        ),
      );
      ms.forEach((_, i) =>
        out(
          JSON.stringify({
            type: "system",
            subtype: "task_started",
            task_id: `ag_${i + 1}`,
            tool_use_id: `toolu_bg${i + 1}`,
            description: `Helper ${i + 1}`,
            session_id: session,
          }),
        ),
      );
      out(JSON.stringify(msg([{ type: "text", text: "I am waiting for all of them." }])));
      out(
        JSON.stringify({
          type: "result",
          subtype: "success",
          is_error: false,
          result: "I am waiting for all of them.",
          session_id: session,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
      let left = ms.length;
      ms.forEach((t, i) => {
        setTimeout(
          () =>
            out(
              JSON.stringify({
                type: "system",
                subtype: "task_progress",
                task_id: `ag_${i + 1}`,
                tool_use_id: `toolu_bg${i + 1}`,
                last_tool_name: "WebSearch",
                description: "",
                session_id: session,
              }),
            ),
          Math.floor(t / 2),
        );
        setTimeout(() => {
          out(
            JSON.stringify({
              type: "system",
              subtype: "task_notification",
              task_id: `ag_${i + 1}`,
              tool_use_id: `toolu_bg${i + 1}`,
              status: "completed",
              summary: `Helper ${i + 1} found 3 rows`,
              session_id: session,
            }),
          );
          left -= 1;
          if (!self) return;
          const text =
            left > 0 ? `Helper ${i + 1} is back, still waiting on ${left}.` : `All ${ms.length} helpers are back.`;
          const reply = async () => {
            out(JSON.stringify(msg([{ type: "text", text }])));
            // with a tail the reply is under way (its words are said) and ends that long after
            if (tail > 0) await sleep(tail);
            out(
              JSON.stringify({
                type: "result",
                subtype: "success",
                is_error: false,
                result: text,
                session_id: session,
                usage: { input_tokens: 1, output_tokens: 1 },
              }),
            );
          };
          // with a lag the reply is a turn of its own that takes a while: what is written meanwhile waits behind it
          if (lag > 0 || tail > 0) queue = queue.then(async () => (await sleep(lag), reply()));
          else void reply();
        }, t);
      });
      break;
    }
    case "echoenv":
      say(`env GH_TOKEN=${process.env.GH_TOKEN ?? "none"} GITHUB_TOKEN=${process.env.GITHUB_TOKEN ?? "none"}`);
      process.stderr.write(`stderr ${process.env.GH_TOKEN ?? "none"}\n`);
      break; // a CLI that echoes its environment
    case "nopartial":
      replay("nopartial");
      break;
    case "tool":
      replay((await callTool(words[1] ?? "schema_describe")).ok ? "tool" : "tool-denied");
      break;
    case "authfail":
      replay("error-auth");
      break;
    case "nomodel":
      replay("error-model");
      break;
    case "maxturns":
      replay("max-turns");
      break;
    case "mcpfail":
      replay("mcp-failed");
      break;
    case "limits":
      out(
        JSON.stringify({
          type: "rate_limit_event",
          rate_limit_info: {
            status: "allowed_warning",
            resetsAt: 1_792_000_000,
            rateLimitType: "five_hour",
            utilization: 0.43,
          },
          session_id: session,
        }),
      );
      say("ok");
      break;
    case "fold":
      folding = true;
      await sleep(Number(words[1] ?? 400));
      folding = false;
      replay("text");
      break; // a turn that reads a mid-turn message at a step boundary and answers it inside the same turn
    case "slow":
      await sleep(Number(words[1] ?? 400));
      replay("text");
      break;
    case "command": // the engine runs a command of its own that says nothing until it ends
      out(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "tu_long", name: "Bash", input: { command: "build" } }] } }));
      await sleep(Number(words[1] ?? 400));
      out(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_long", content: "built" }] } }));
      replay("text");
      break;
    case "hang":
      out(
        JSON.stringify(
          bin === "codex"
            ? { type: "thread.started", thread_id: session }
            : {
                type: "system",
                subtype: "init",
                session_id: session,
                mcp_servers: [{ name: "vyre", status: "connected" }],
              },
        ),
      );
      setInterval(() => undefined, 60_000);
      await new Promise(() => undefined);
      break;
    case "die":
      process.stderr.write("boom: the engine crashed\n");
      process.exit(3);
      break;
    case "plugins":
      say(pluginsSeen());
      break;
    case "pluginenv":
      say(pluginEnv());
      break;
    case "skills":
      say(skillsSeen());
      break;
    case "/compact":
      out(
        JSON.stringify({
          type: "system",
          subtype: "compact_boundary",
          session_id: session,
          compact_metadata: { trigger: "manual", pre_tokens: 50_000, post_tokens: 3_000 },
        }),
      );
      out(
        JSON.stringify({
          type: "result",
          subtype: "success",
          is_error: false,
          result: "",
          session_id: session,
          usage: { input_tokens: 50_000, output_tokens: 900 },
        }),
      );
      break;
    case "env":
      say(Object.keys(process.env).sort().join(","));
      break;
    default:
      say(prompt);
  }
}

if (bin === "claude") {
  // Persistent: one user message per line on stdin, answered in order.
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    buf += d;
    let at = buf.indexOf("\n");
    while (at >= 0) {
      const line = buf.slice(0, at);
      buf = buf.slice(at + 1);
      at = buf.indexOf("\n");
      if (line.trim() === "") continue;
      let prompt = "";
      try {
        prompt = JSON.parse(line)
          .message.content.map((c) => c.text ?? "")
          .join("\n");
      } catch {
        continue;
      }
      // the real engine echoes each user message when it takes it up (--replay-user-messages): here, when the turn for it starts, or at once when a running "fold" turn takes it in
      if (!folding && /^\s*fold\b/.test(prompt))
        folding = true; // the turn is under way the moment its message is in
      else if (folding) {
        if (argv.includes("--replay-user-messages"))
          out(
            JSON.stringify({
              type: "user",
              isReplay: true,
              message: { role: "user", content: [{ type: "text", text: prompt }] },
            }),
          );
        continue;
      }
      queue = queue.then(() => {
        if (argv.includes("--replay-user-messages"))
          out(
            JSON.stringify({
              type: "user",
              isReplay: true,
              message: { role: "user", content: [{ type: "text", text: prompt }] },
            }),
          );
        return run(prompt);
      });
    }
  });
  process.stdin.on("end", () => {
    queue.then(() => process.exit(0));
  });
} else {
  // One-shot: the whole prompt on stdin, one answer, exit.
  let prompt = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    prompt += d;
  });
  process.stdin.on("end", async () => {
    await run(prompt);
  });
}
