// A stand-in for `claude` (Claude Code headless, stream-json) for the session-opener tests. The test launcher starts it with the argv the driver built (program name first), so the
// opener is tested through a real process: the environment, the pipes, the exit code and stderr are the real ones. It never prints a secret on its own account: the scenarios that do
// ("leak", "die") exist to prove the scrubber removes it on the way out.
//
// The first word of the prompt picks the scenario:
//   hello     two text deltas, usage, success (a streamed reply)
//   envcheck  which of the key variables are set and how long they are, whether any argv word holds one, whether the MCP token is in env and not in argv, the variable names the process has
//   leak      the key value in the reply text AND on stderr (the scrubber must remove both)
//   die       writes the key to stderr and exits 3 without a result
//   authfail  a result line that is an error (an expired sign-in)
//   send      "send <address> [from] [mailboxId]": calls the mail_send tool over the Vyre MCP server named in --mcp-config (stdio shim or loopback URL, the same ways the real CLI would) and answers with
//             what the tool said, "mail_send answered: <text>" or "mail_send refused: <text>" (a Gate hold, a refusal) or "mcp error: <message>". Lets a test drive the Gate path end to end.
//   tool      "tool <name> <json arguments>": calls any tool over the Vyre MCP server and answers "<name> answered: <text>" or "<name> refused: <text>" (or "mcp error: ..."). A model that reads memory through its tools.
//   toolslow  "toolslow <ms> <name> <json arguments>": waits <ms> (another agent's turn is made in that time), then finds the tool with tool_search and calls it, answering as "tool" does. A model that reads nothing and writes later.
//   skillscheck  lists the skills in the --plugin-dir named vyre, where Claude Code gets its own: "skills: <name>=<description>=<files>; ..." and whether Skill is an allowed tool
//   anything else answers with the prompt it was given
// These are picked by the prompt's last line (the person's message comes last, after the turn context and any recent messages a fresh session is given):
//   resumecheck  "resumed=<the --resume id or none> session=<this session's id>"
//   rawecho      answers with the whole prompt it was given, turn context included
//   syscheck <word> ...   which of those words are in the --append-system-prompt argument ("A=yes B=no"), then the --resume id (or none) and the session id
//   histcheck    "a=yes b=no c=no": whether the thread so far it was given holds the asks "writefile a.txt", "writefile b.txt", "writefile c.txt"
//   writefile <name> <words> / rmfile <name>  change a file in the engine's own folder, answering "wrote <name>" / "removed <name>"
//   whereami     "ran-on=<FAKE_WHERE or space> handover=<yes when the turn went on after its computer slept>"
//   slowwhere    "first part. " at once, then after FAKE_SLOW_MS the same as whereami
//   twosubagents  Claude Code starting two subagents of its own (Agent calls), whose own lines carry parent_tool_use_id: the first works with a shell command and says words nobody should read as the
//                 reply, the second reads a file; each returns its answer at a different time, then the engine answers. A turn of about six seconds
//   howmany       says the line of its turn context that counts the helpers it started in the background
//   bgsubagents   Claude Code starting THREE helpers in the background (Agent calls with run_in_background, as in the owner's rc.28 chat): each launch call returns "Async agent launched successfully." at once, the
//                 turn says "I am waiting for all three." and ends. The helpers finish FAKE_BG_MS later (default 5000,10000,15000, one per helper): each ends with a task_progress half way and a
//                 task_notification, and the engine wakes itself as the real one does: a status line after the first two ("Helper 1 is back, still waiting on 2."), the answer after the last ("All three helpers are
//                 back. Ranked list ready.")
//   /compact ... compacts the way Claude Code does: a compact_boundary line (42000 tokens before, 2500 after), then an empty success result
// An initialize control request answers with the models of its /model picker: one model no release has heard of.
// Sessions are kept the way the real CLI keeps them: a file per session id under $HOME/.fake-claude/sessions, with the last line of every prompt it was sent. `--resume <id>` of a session with no file
// says so in the real CLI's words on stderr and exits 1 before reading anything.
import process from "node:process";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const resumed = flag("--resume");
// a sandbox has a pid namespace of its own, where pids repeat from one process to the next: a new session's id is the pid and a random part, as unique as the real CLI's
const session = resumed ?? `fake-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
const sessionFile = path.join(process.env.HOME ?? "/tmp", ".fake-claude", "sessions", session);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const KEYS = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "CODEX_API_KEY", "XAI_API_KEY"];
const secret = () => KEYS.map((k) => process.env[k]).find((v) => v !== undefined && v !== "") ?? "";
let sendSequence = 0;

if (argv.includes("--version")) {
  process.stdout.write("claude fake 0.0.0\n");
  process.exit(0);
}
if (resumed !== undefined && !fs.existsSync(sessionFile)) {
  process.stderr.write(`No conversation found with session ID: ${resumed}\n`);
  process.exit(1);
}
/** The session's file in the engine's home, with the last line of a prompt it was sent. */
function keep(line) {
  // `--no-session-persistence` (the chat-title helper passes it) keeps no session on disk, as the real CLI does
  if (argv.includes("--no-session-persistence")) return;
  try {
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
    fs.appendFileSync(sessionFile, `${line}\n`);
  } catch {
    /* a home that cannot be written is the test's to notice */
  }
}

let FOLDER_DOWN = [];
const init = () =>
  out({ type: "system", subtype: "init", session_id: session, mcp_servers: [{ name: "vyre", status: "connected" }, ...FOLDER_DOWN] });
/** The first 12 hex of the SHA-256 of a text, through the platform's Web Crypto (no crypto import in a host fixture, boundary B3). */
async function sha12(text) {
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Buffer.from(d).toString("hex").slice(0, 12);
}

/** Which process and session served a turn, for a test that proves one warm session served several (added to the "toolfind" and goal wake-up answers only). */
const servedBy = () => ` [pid=${process.pid} session=${session}]`;
let lastReply = "";
function reply(parts) {
  lastReply = parts.join("");
  init();
  out({ type: "stream_event", event: { type: "message_start", message: { id: `m_${Date.now()}` } } });
  for (const text of parts)
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    });
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    result: parts.join(""),
    session_id: session,
    usage: { input_tokens: 11, output_tokens: 7 },
  });
}

// ---- MCP client, just enough to call one tool -----------------------------------------------------------------------------------------------------------------------------------------
const expand = (v) => String(v).replace(/\$\{([A-Z0-9_]+)\}/g, (_, k) => process.env[k] ?? "");

/** One JSON-RPC conversation with the vyre MCP server: initialize, initialized, then calls. stdio: a child process, one JSON message per line. http: POSTs, with the session id the server answers. */
async function mcpOpen() {
  const cfg = JSON.parse(flag("--mcp-config") ?? "{}").mcpServers?.vyre;
  if (!cfg) throw new Error("there is no vyre MCP server in --mcp-config");
  let id = 0;
  let request;
  let notify;
  let close = () => {};
  if (cfg.command) {
    const env = {
      ...process.env,
      ...Object.fromEntries(Object.entries(cfg.env ?? {}).map(([k, v]) => [k, expand(v)])),
    };
    const child = spawn(cfg.command, cfg.args ?? [], { env, stdio: ["pipe", "pipe", "inherit"] });
    const waiting = new Map();
    let lines = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      lines += d;
      for (let at = lines.indexOf("\n"); at >= 0; at = lines.indexOf("\n")) {
        const line = lines.slice(0, at);
        lines = lines.slice(at + 1);
        if (line.trim() === "") continue;
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        const w = waiting.get(m.id);
        if (w) {
          waiting.delete(m.id);
          w(m);
        }
      }
    });
    child.on("exit", () => {
      for (const w of waiting.values()) w({ error: { message: "the MCP shim ended" } });
      waiting.clear();
    });
    request = (method, params) =>
      new Promise((resolve) => {
        const n = ++id;
        waiting.set(n, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
      });
    notify = (method) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
    };
    close = () => {
      try {
        child.stdin.end();
      } catch {
        /* gone */
      }
    };
  } else {
    let session;
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...Object.fromEntries(Object.entries(cfg.headers ?? {}).map(([k, v]) => [k.toLowerCase(), expand(v)])),
    };
    const post = async (body) => {
      const r = await fetch(cfg.url, {
        method: "POST",
        headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      const sid = r.headers.get("mcp-session-id");
      if (sid) session = sid;
      const text = await r.text();
      if (text.trim() === "") return null;
      if ((r.headers.get("content-type") ?? "").includes("text/event-stream")) {
        const data = text
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim());
        return data.length ? JSON.parse(data[data.length - 1]) : null;
      }
      return JSON.parse(text);
    };
    request = (method, params) => post({ jsonrpc: "2.0", id: ++id, method, params });
    notify = (method) => {
      void post({ jsonrpc: "2.0", method });
    };
  }
  const hello = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "fake-cli", version: "0.0.0" },
  });
  if (hello?.error) throw new Error(hello.error.message ?? "the MCP server refused initialize");
  notify("notifications/initialized");
  return { call: (name, args) => request("tools/call", { name, arguments: args }), close };
}

async function sendMail(prompt) {
  const [, address, ...rest] = prompt.trim().split(/\s+/);
  const mailbox = rest[0] === "from" ? rest[1] : rest[0];
  if (!address) {
    reply(["mcp error: say who to send to"]);
    return;
  }
  let mcp;
  try {
    mcp = await mcpOpen();
    const idempotencyKey = `fake-send-${address}-${mailbox ?? "default"}-${++sendSequence}`;
    const r = await mcp.call("mail_send", {
      mailboxId: mailbox ?? "mbx_a1b2c3",
      to: [{ address }],
      subject: "Hello from the fake engine",
      text: "Sent by the fake engine.",
      idempotencyKey,
    });
    if (r?.error) {
      reply([`mcp error: ${r.error.message ?? "the call failed"}`]);
      return;
    }
    const text = (r?.result?.content ?? []).map((c) => c.text ?? "").join("\n");
    reply([`mail_send ${r?.result?.isError ? "refused" : "answered"}: ${text}`]);
  } catch (e) {
    reply([`mcp error: ${e instanceof Error ? e.message : "the call failed"}`]);
  } finally {
    mcp?.close();
  }
}

/** The turn context an engine puts in front of the message is system context a real model reads and does not act on as a command: this fake picks its scenario from the words after it. */
const withoutContext = (p) => p.replace(/^<vyre-context>[\s\S]*?<\/vyre-context>\s*/, "");

async function callTool(prompt, search = false) {
  const m = /^\s*tool(?:find)?\s+(\S+)\s*(.*)$/s.exec(prompt);
  if (!m) {
    reply(["mcp error: say which tool"]);
    return;
  }
  let args = {};
  try {
    args = m[2].trim() === "" ? {} : JSON.parse(m[2]);
  } catch {
    reply(["mcp error: the arguments are not JSON"]);
    return;
  }
  let mcp;
  try {
    mcp = await mcpOpen();
    // a tool that is not in the first list is found with tool_search first, as a CLI engine's model does
    if (search) await mcp.call("tool_search", { query: m[1] });
    const r = await mcp.call(m[1], args);
    if (r?.error) {
      reply([`mcp error: ${r.error.message ?? "the call failed"}`]);
      return;
    }
    const text = (r?.result?.content ?? []).map((c) => c.text ?? "").join("\n");
    reply([`${m[1]} ${r?.result?.isError ? "refused" : "answered"}: ${text}${search ? servedBy() : ""}`]);
  } catch (e) {
    reply([`mcp error: ${e instanceof Error ? e.message : "the call failed"}`]);
  } finally {
    mcp?.close();
  }
}

/** What Claude Code would find of the skills Vyre gives it, and whether it may open one. */
function skillsCheck() {
  const base = path.join(process.argv.find((a, i) => process.argv[i - 1] === "--plugin-dir" && path.basename(a) === "vyre") ?? "/nowhere", "skills");
  let dirs = [];
  try {
    dirs = fs
      .readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    /* none */
  }
  const walk = (d, rel = "") => {
    try {
      return fs
        .readdirSync(d, { withFileTypes: true })
        .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`]));
    } catch {
      return [];
    }
  };
  const rows = dirs.map((n) => {
    let desc = "";
    try {
      desc = (
        fs
          .readFileSync(path.join(base, n, "SKILL.md"), "utf8")
          .split("\n")
          .find((l) => l.startsWith("description:")) ?? ""
      ).replace(/^description:\s*/, "");
    } catch {
      desc = "NO SKILL.md";
    }
    return `${n}=${desc}=${walk(path.join(base, n))
      .filter((f) => f !== "SKILL.md")
      .sort()
      .join(",")}`;
  });
  const i = argv.indexOf("--allowedTools");
  const allowed =
    i >= 0 ? argv.slice(i + 1).filter((a, k, all) => !all.slice(0, k + 1).some((x) => x.startsWith("--"))) : [];
  return `skills: ${rows.join("; ") || "none"} | Skill allowed: ${allowed.includes("Skill")}`;
}

// A real claude merges a user message that arrives while it is mid-turn into that turn (one result for both) instead of answering it as a turn of its own. `holding` is the part of a turn where the fake does the same:
// what arrives then is absorbed into the running turn's answer, and no second result follows.
let holding = false;
const absorbed = [];

/**
 * "steps": a turn of three requests the way Claude Code makes them: each re-sends the whole chat from the provider's cache (40,000 tokens read, a few fresh), and the result line adds the three together.
 * The init line names the model it ran on, the chat picked none; a limit reading follows, as the real one sends it.
 */
function steps() {
  out({
    type: "system",
    subtype: "init",
    session_id: session,
    model: "claude-sonnet-4-5",
    mcp_servers: [{ name: "vyre", status: "connected" }],
  });
  const usage = (n) => ({
    input_tokens: 5,
    cache_read_input_tokens: 40_000,
    cache_creation_input_tokens: 100 * n,
    output_tokens: 20,
  });
  for (let n = 1; n <= 3; n++)
    out({
      type: "assistant",
      message: {
        id: `m_steps_${process.pid}_${n}`,
        model: "claude-sonnet-4-5",
        content: [{ type: "text", text: n === 3 ? "three requests made." : "" }],
        usage: usage(n),
      },
    });
  out({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      rateLimitType: "five_hour",
      utilization: 0.42,
      resetsAt: Math.floor(Date.now() / 1000) + 3600,
    },
  });
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "three requests made.",
    session_id: session,
    total_cost_usd: 0.31,
    usage: { input_tokens: 15, cache_read_input_tokens: 120_000, cache_creation_input_tokens: 600, output_tokens: 60 },
    modelUsage: { "claude-sonnet-4-5": { inputTokens: 15 } },
  });
}

/**
 * "slow <words> <ms>": a reply that arrives the way a real one does: a pause before the first word, then the words one by one as partial messages (stream_event text deltas), then the whole assistant message
 * (which repeats the text) and the result. A screen that shows the text only when the turn ends, or shows it twice, is caught by it.
 */
async function slow(prompt) {
  const m = /^\s*slow\s+(\d+)\s+(\d+)/.exec(prompt);
  const n = m ? Number(m[1]) : 6,
    ms = m ? Number(m[2]) : 500;
  init();
  const mid = `m_slow_${process.pid}_${Date.now()}`; // the partial messages and the whole one carry the same message id, as the real CLI's do
  out({ type: "stream_event", event: { type: "message_start", message: { id: mid } } });
  await new Promise((res) => setTimeout(res, ms * 2));
  const words = Array.from({ length: n }, (_, i) => `word${i + 1}`);
  for (const w of words) {
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `${w} ` } },
    });
    await new Promise((res) => setTimeout(res, ms));
  }
  const full = words.map((w) => `${w} `).join("");
  out({
    type: "assistant",
    message: { id: mid, content: [{ type: "text", text: full }], usage: { input_tokens: 9, output_tokens: n } },
  });
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    result: full,
    session_id: session,
    usage: { input_tokens: 9, output_tokens: n },
  });
}

/**
 * "think <ms>": a reply that works before it speaks, the way a real one does: it thinks (thinking deltas), reads a file (a Read tool call and its result), thinks again, reads another, then answers in words.
 * The line under the reply must say so while it happens, and "Worked for N s" must stay under the finished reply.
 */
async function think(prompt) {
  const m = /^\s*think\s+(\d+)/.exec(prompt);
  const ms = m ? Number(m[1]) : 600;
  const wait = (n) => new Promise((res) => setTimeout(res, n));
  init();
  const mid = `m_think_${process.pid}_${Date.now()}`;
  out({ type: "stream_event", event: { type: "message_start", message: { id: mid } } });
  const thought = async (text) => {
    for (const w of text.split(" ")) {
      out({
        type: "stream_event",
        event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: `${w} ` } },
      });
      await wait(60);
    }
  };
  await thought("I should look at the notes first and then compare them with the plan.");
  await wait(ms);
  out({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 1,
      content_block: { type: "tool_use", id: `toolu_a_${process.pid}`, name: "Read" },
    },
  });
  // the whole message arrives with the call's input, as the real CLI's does
  out({
    type: "assistant",
    message: {
      id: `m_ta_${process.pid}`,
      content: [
        { type: "tool_use", id: `toolu_a_${process.pid}`, name: "Read", input: { file_path: "/work/notes/model.ts" } },
      ],
    },
  });
  await wait(ms * 2);
  out({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: `toolu_a_${process.pid}`, content: "ok" }] },
  });
  await thought("That covers the first part, now the second file.");
  out({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 2,
      content_block: { type: "tool_use", id: `toolu_b_${process.pid}`, name: "WebSearch" },
    },
  });
  out({
    type: "assistant",
    message: {
      id: `m_tb_${process.pid}`,
      content: [
        { type: "tool_use", id: `toolu_b_${process.pid}`, name: "WebSearch", input: { query: "stream pacing" } },
      ],
    },
  });
  await wait(ms * 2);
  out({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: `toolu_b_${process.pid}`, content: "ok" }] },
  });
  // a command with a secret in it: it must never be shown, only "Running a command"
  out({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 2,
      content_block: { type: "tool_use", id: `toolu_c_${process.pid}`, name: "Bash" },
    },
  });
  out({
    type: "assistant",
    message: {
      id: `m_tc_${process.pid}`,
      content: [
        {
          type: "tool_use",
          id: `toolu_c_${process.pid}`,
          name: "Bash",
          input: {
            command:
              "curl -H 'Authorization: Bearer sk-ant-FAKESECRETFAKESECRET123456' https://example.com/x?token=abc",
          },
        },
      ],
    },
  });
  await wait(ms * 2);
  out({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: `toolu_c_${process.pid}`, content: "ok" }] },
  });
  await wait(ms);
  const words = ["The", "notes", "agree", "with", "the", "plan."];
  for (const w of words) {
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 3, delta: { type: "text_delta", text: `${w} ` } },
    });
    await wait(120);
  }
  const full = words.map((w) => `${w} `).join("");
  out({
    type: "assistant",
    message: {
      id: mid,
      content: [{ type: "text", text: full }],
      usage: { input_tokens: 9, output_tokens: words.length },
    },
  });
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    result: full,
    session_id: session,
    usage: { input_tokens: 9, output_tokens: words.length },
  });
}

/** "flurry <secs>": a model that works fast: for <secs> seconds it makes a tool call every 250 ms (different tools, each answered at once), then answers in words. For the calm line's proof. */
async function flurry(prompt) {
  const m = /^\s*flurry\s+(\d+)/.exec(prompt);
  const secs = m ? Number(m[1]) : 15;
  const wait = (n) => new Promise((res) => setTimeout(res, n));
  init();
  const mid = `m_flurry_${process.pid}_${Date.now()}`;
  out({ type: "stream_event", event: { type: "message_start", message: { id: mid } } });
  const tools = [
    ["Read", { file_path: "/work/a/one.ts" }],
    ["Grep", { pattern: "stream" }],
    ["WebSearch", { query: "calm line" }],
    ["Read", { file_path: "/work/a/two.ts" }],
    ["Glob", { pattern: "*.ts" }],
    ["Bash", { command: "ls" }],
  ];
  const end = Date.now() + secs * 1000;
  for (let i = 0; Date.now() < end; i++) {
    const [name, input] = tools[i % tools.length];
    const id = `toolu_f${i}_${process.pid}`;
    out({
      type: "stream_event",
      event: { type: "content_block_start", index: 1, content_block: { type: "tool_use", id, name } },
    });
    out({
      type: "assistant",
      message: { id: `m_f${i}_${process.pid}`, content: [{ type: "tool_use", id, name, input }] },
    });
    await wait(125);
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
    await wait(125);
  }
  const words = ["All", "done", "quietly."];
  for (const w of words) {
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 3, delta: { type: "text_delta", text: `${w} ` } },
    });
    await wait(100);
  }
  const full = words.map((w) => `${w} `).join("");
  out({
    type: "assistant",
    message: {
      id: mid,
      content: [{ type: "text", text: full }],
      usage: { input_tokens: 9, output_tokens: words.length },
    },
  });
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    result: full,
    session_id: session,
    usage: { input_tokens: 9, output_tokens: words.length },
  });
}

/** A line of a message as an instruction: a picked option reads "Answered: <label> (<key>)", and the label is what a model acts on. */
const picked = (l) =>
  l
    .trim()
    .replace(/^Answered:\s*/, "")
    .replace(/\s\(\w+\)$/, "");

/** "askhold <ms> <json>": asks the question over MCP (ask_question), then keeps its turn open for <ms> as a model does while it finishes its sentence, and only then ends it. */
async function askHold(prompt) {
  const m = /^\s*askhold\s+(\d+)\s+(.*)$/s.exec(prompt);
  if (!m) {
    reply(["askhold: say how long and what to ask"]);
    return;
  }
  let args = {};
  try {
    args = JSON.parse(m[2].trim());
  } catch {
    reply(["askhold: the question is not JSON"]);
    return;
  }
  let mcp;
  try {
    mcp = await mcpOpen();
    const r = await mcp.call("ask_question", args);
    holding = true;
    init();
    // while it finishes its work the model reads a few files: each is a tool call and its result, a step boundary the engine looks at for steering
    const until = Date.now() + Number(m[1]);
    for (let n = 1; Date.now() < until; n++) {
      out({
        type: "assistant",
        message: {
          id: `m_step${n}`,
          content: [{ type: "tool_use", id: `toolu_step${n}`, name: "Read", input: { file_path: "/tmp/x" } }],
        },
      });
      await new Promise((res) => setTimeout(res, 150));
      out({
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: `toolu_step${n}`, content: "ok" }] },
      });
      await new Promise((res) => setTimeout(res, 150));
    }
    holding = false;
    const merged = absorbed.splice(0, absorbed.length);
    // The real engine reads a mid-turn message at its next step and acts on it inside the turn it is running: one that carries a new instruction (askhold ...) is carried out here, before the turn's one result.
    const next = merged
      .flatMap((p) => p.split("\n"))
      .map(picked)
      .reverse()
      .find((l) => /^askhold\s+\d+/.test(l));
    if (next) {
      mcp?.close();
      mcp = undefined;
      await askHold(next);
      return;
    }
    reply([
      r?.error || r?.result?.isError
        ? `ask_question refused: ${JSON.stringify(r)}`
        : `I have asked; waiting for your answer.${merged.length ? ` Merged: ${merged.join(" | ")}` : ""}`,
    ]);
  } catch (e) {
    reply([`mcp error: ${e instanceof Error ? e.message : "the call failed"}`]);
  } finally {
    mcp?.close();
  }
}

async function run(raw) {
  const prompt = withoutContext(raw);
  // memory's learning pass (LEARN_SYSTEM in modules/memory/handlers/learn.ts) asks for a list of what to keep: read, and nothing worth keeping
  if (`${argv.join("\n")}\n${raw}`.includes("You keep one person's private memory.")) {
    reply(['{"ops":[]}']);
    return;
  }
  const lastLine = (prompt.trim().split("\n").at(-1) ?? "").trim();
  keep(lastLine);
  if (lastLine === "resumecheck") {
    reply([`resumed=${resumed ?? "none"} session=${session}`]);
    return;
  }
  // "writefile <name> <words>" writes the file in the engine's own folder; "rmfile <name>" removes it (a stand-in agent that changes its work folder; Rewind's proof)
  const wf = /^writefile\s+(\S+)\s*(.*)$/.exec(lastLine);
  if (wf) {
    fs.mkdirSync(path.dirname(path.join(process.cwd(), wf[1])), { recursive: true });
    fs.writeFileSync(path.join(process.cwd(), wf[1]), `${wf[2]}\n`);
    reply([`wrote ${wf[1]}`]);
    return;
  }
  if (/^rmfile\s+\S+$/.test(lastLine)) {
    fs.rmSync(path.join(process.cwd(), lastLine.split(/\s+/)[1]), { force: true });
    reply([`removed ${lastLine.split(/\s+/)[1]}`]);
    return;
  }
  // "syscheck A B": which words the engine was given in its instructions, and whether this process was started to resume
  const sys = /^syscheck\s+(.+)$/.exec(lastLine);
  if (sys) {
    const given = flag("--append-system-prompt") ?? "";
    const found = sys[1].split(/\s+/).map((w) => `${w}=${given.includes(w) ? "yes" : "no"}`);
    reply([`${found.join(" ")} resumed=${resumed ?? "none"} session=${session}`]);
    return;
  }
  // "histcheck": which of the earlier asks of the Rewind proof it was given as the thread so far, in a short answer (a whole-prompt echo grows the history it is checked against)
  if (lastLine === "histcheck") {
    const seen = raw.slice(Math.max(0, raw.indexOf("</vyre-context>")));
    reply([["a", "b", "c"].map((k) => `${k}=${seen.includes(`writefile ${k}.txt`) ? "yes" : "no"}`).join(" ")]);
    return;
  }
  // a turn woken by an answered folder card is asked to take up the message that waited: show what it was given
  if (lastLine === "rawecho" || lastLine.endsWith("that was waiting for this.")) {
    reply([raw]);
    return;
  }
  // where the engine ran (lane l-runson): FAKE_WHERE is set by the test's launcher on the person's computer; a turn that went on after the computer slept says so
  // "keycheck": which key the engine was started with, as a short hash (never the key), and where it ran: the Vault matrix (test/support/vault-matrix.ts) checks the right value was filled
  if (lastLine === "keycheck") {
    reply([`key=${secret() === "" ? "none" : await sha12(secret())} ran-on=${process.env.FAKE_WHERE ?? "space"}`]);
    return;
  }
  if (lastLine === "whereami") {
    reply([
      `ran-on=${process.env.FAKE_WHERE ?? "space"} handover=${raw.includes("which went to sleep") ? "yes" : "no"}`,
    ]);
    return;
  }
  // "slowwhere": the first words at once, the rest after FAKE_SLOW_MS (default 4 s): a turn that is in the middle when its computer goes away
  if (lastLine === "slowwhere") {
    init();
    out({ type: "stream_event", event: { type: "message_start", message: { id: `m_sw_${process.pid}` } } });
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "first part. " } },
    });
    await new Promise((res) => setTimeout(res, Number(process.env.FAKE_SLOW_MS ?? 4000)));
    const rest = `ran-on=${process.env.FAKE_WHERE ?? "space"} handover=${raw.includes("which went to sleep") ? "yes" : "no"}`;
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: rest } },
    });
    out({
      type: "result",
      subtype: "success",
      is_error: false,
      result: `first part. ${rest}`,
      session_id: session,
      usage: { input_tokens: 5, output_tokens: 5 },
    });
    return;
  }
  if (lastLine === "twosubagents") {
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const asst = (parent, content) =>
      out({
        type: "assistant",
        parent_tool_use_id: parent,
        message: {
          id: `m_${Math.random().toString(36).slice(2, 8)}`,
          model: "claude-sonnet-fake",
          content,
          usage: { input_tokens: 9, output_tokens: 3 },
        },
      });
    const done = (parent, id, text) =>
      out({
        type: "user",
        parent_tool_use_id: parent,
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] },
      });
    init();
    asst(null, [
      { type: "text", text: "I will start two subagents." },
      {
        type: "tool_use",
        id: "toolu_a",
        name: "Agent",
        input: { description: "Test the terminal", prompt: "run echo hello" },
      },
      {
        type: "tool_use",
        id: "toolu_b",
        name: "Agent",
        input: { description: "Test the browser", prompt: "open the page" },
      },
    ]);
    await sleep(1500);
    asst("toolu_a", [
      { type: "text", text: "SUBAGENT-CHATTER-A nobody reads this as the reply" },
      { type: "tool_use", id: "tu_a1", name: "Bash", input: { command: "echo hello" } },
    ]);
    asst("toolu_b", [{ type: "tool_use", id: "tu_b1", name: "Read", input: { file_path: "/work/page.html" } }]);
    await sleep(2500);
    done("toolu_a", "tu_a1", "hello");
    done(null, "toolu_a", [{ type: "text", text: "The terminal works. I ran echo and saw hello." }]);
    await sleep(1500);
    done("toolu_b", "tu_b1", "<html>");
    done(null, "toolu_b", "The browser opened the page and it loaded.");
    out({ type: "stream_event", event: { type: "message_start", message: { id: "m_fin" } } });
    out({
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Both subagents finished." } },
    });
    out({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "Both subagents finished.",
      session_id: session,
      usage: { input_tokens: 20, output_tokens: 8 },
    });
    return;
  }
  if (lastLine === "howmany") {
    // answers with the one line of its turn context that counts the helpers it started in the background (Vyre's own count)
    const m = /\d+ of \d+ helpers or jobs you started in the background[^\n]*?(?:\.|$)/m.exec(raw);
    reply([m ? m[0].replace(/ Vyre wakes you once.*$/, "") : "no count in my context"]);
    return;
  }
  if (lastLine === "bgsubagents") {
    const times = (process.env.FAKE_BG_MS ?? "5000,10000,15000").split(",").map(Number);
    const msg = (content) => ({
      type: "assistant",
      parent_tool_use_id: null,
      session_id: session,
      message: {
        id: `m_${Math.random().toString(36).slice(2, 8)}`,
        model: "claude-sonnet-fake",
        content,
        usage: { input_tokens: 9, output_tokens: 3 },
      },
    });
    init();
    out(
      msg(
        times.map((_, i) => ({
          type: "tool_use",
          id: `toolu_bg${i + 1}`,
          name: "Agent",
          input: { description: `Research applicants batch ${i + 1}`, prompt: "go", run_in_background: true },
        })),
      ),
    );
    times.forEach((_, i) =>
      out({
        type: "user",
        parent_tool_use_id: null,
        session_id: session,
        message: {
          role: "user",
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
          description: `Research applicants batch ${i + 1}`,
        },
      }),
    );
    times.forEach((_, i) =>
      out({
        type: "system",
        subtype: "task_started",
        task_id: `ag_${i + 1}`,
        tool_use_id: `toolu_bg${i + 1}`,
        description: `Research applicants batch ${i + 1}`,
        session_id: session,
      }),
    );
    // FAKE_BG_HOLD_MS keeps the turn running that long before its result, so a test can act while it runs
    await new Promise((r) => setTimeout(r, Number(process.env.FAKE_BG_HOLD_MS ?? 0)));
    out(msg([{ type: "text", text: "I am waiting for all three." }]));
    out({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "I am waiting for all three.",
      session_id: session,
      usage: { input_tokens: 20, output_tokens: 8 },
    });
    let left = times.length;
    times.forEach((t, i) => {
      const steps = ["Reading the first profile", "Ranking the rows"];
      setTimeout(
        () =>
          out({
            type: "system",
            subtype: "task_progress",
            task_id: `ag_${i + 1}`,
            tool_use_id: `toolu_bg${i + 1}`,
            description: steps[0],
            session_id: session,
          }),
        Math.floor(t / 3),
      );
      setTimeout(
        () =>
          out({
            type: "system",
            subtype: "task_progress",
            task_id: `ag_${i + 1}`,
            tool_use_id: `toolu_bg${i + 1}`,
            description: steps[1],
            session_id: session,
          }),
        Math.floor((2 * t) / 3),
      );
      setTimeout(() => {
        out({
          type: "system",
          subtype: "task_notification",
          task_id: `ag_${i + 1}`,
          tool_use_id: `toolu_bg${i + 1}`,
          status: "completed",
          summary: `Batch ${i + 1}: 11 applicants ranked`,
          session_id: session,
        });
        left -= 1;
        const text =
          left > 0
            ? `Helper ${i + 1} is back, still waiting on ${left}.`
            : "All three helpers are back. Ranked list ready.";
        out(msg([{ type: "text", text }]));
        out({
          type: "result",
          subtype: "success",
          is_error: false,
          result: text,
          session_id: session,
          usage: { input_tokens: 20, output_tokens: 8 },
        });
      }, t);
    });
    return;
  }
  if (/^\/compact\b/.test(prompt.trim())) {
    out({
      type: "system",
      subtype: "compact_boundary",
      session_id: session,
      compact_metadata: { trigger: "manual", pre_tokens: 42_000, post_tokens: 2_500 },
    });
    out({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "",
      session_id: session,
      usage: { input_tokens: 42_000, output_tokens: 700 },
    });
    return;
  }
  // a goal's wake-up (its context names the goal and why the lead was woken): the lead tries the owner's control, as a model might, so a test can prove nobody asked
  // (a resumed session is sent only the parts of its context that changed, so the goal's id may be in an earlier turn: it is kept in the folder)
  let woken = /goalId (gol_[a-z0-9]+)/.exec(raw);
  const idFile = path.join(process.cwd(), "fake-goal-id.txt");
  if (woken) {
    try {
      fs.writeFileSync(idFile, woken[1]);
    } catch {
      /* not writable */
    }
  } else if (/You were woken because/.test(raw)) {
    try {
      const id = fs.readFileSync(idFile, "utf8").trim();
      if (id) woken = [id, id];
    } catch {
      /* none kept */
    }
  }
  if (woken && /You were woken because/.test(raw)) {
    // the lead tries the owner's control, then reports its check-in as a good lead does, so the next wake-up is not held back by this one
    let said = "";
    let mcp;
    try {
      mcp = await mcpOpen();
      await mcp.call("tool_search", { query: "goals_extend" });
      const r = await mcp.call("goals_extend", { goalId: woken[1], deadline: Date.now() + 30 * 86_400_000 });
      said = r?.error
        ? `mcp error: ${r.error.message ?? "the call failed"}`
        : `goals_extend ${r?.result?.isError ? "refused" : "answered"}: ${(r?.result?.content ?? []).map((c) => c.text ?? "").join("\n")}`;
      said = `${said}${servedBy()}`;
      const wakeId = /wakeId (\S+)\. End this turn/.exec(raw)?.[1];
      await mcp.call("tool_search", { query: "goals_checkin_post" });
      await mcp.call("goals_checkin_post", { goalId: woken[1], ...(wakeId ? { wakeId } : {}), summary: "Checked in." });
    } catch (e) {
      said = said || `mcp error: ${e instanceof Error ? e.message : "the call failed"}`;
    } finally {
      mcp?.close();
    }
    // the lead's text is also left in the folder it works in, for a test to read
    try {
      fs.appendFileSync(path.join(process.cwd(), "fake-wake-result.txt"), `${said.replace(/\n/g, " ")}\n`);
    } catch {
      /* a folder that cannot be written is the test's to notice */
    }
    reply([said]);
    return;
  }
  // (the wake-up is judged before any "tool" line: a wake-up turn is sent the chat's earlier lines too)
  // a "tool" line is the person's message, which comes last and may follow context or memory the engine put in front of it
  const slowLine = prompt
    .split("\n")
    .reverse()
    .find((l) => /^toolslow\s+\d+\s+\S+/.test(l));
  if (slowLine) {
    const sm = /^toolslow\s+(\d+)\s+(.*)$/s.exec(slowLine);
    await new Promise((r) => setTimeout(r, Number(sm[1])));
    await callTool(`tool ${sm[2]}`, true);
    return;
  }
  const toolLine = prompt
    .split("\n")
    .reverse()
    .find((l) => /^tool\s+\S+/.test(l));
  if (toolLine) {
    await callTool(toolLine);
    return;
  }
  // "toolfind <name> <json>": the same, after tool_search found the tool (a goal tool is not in the first list)
  // (a poke's line reads "<person> poked <agent>: toolfind ...", so the words may follow a prefix)
  const findLine = prompt
    .split("\n")
    .reverse()
    .find((l) => /(^|:\s)toolfind\s+\S+/.test(l));
  if (findLine) {
    await callTool(findLine.slice(findLine.indexOf("toolfind")), true);
    return;
  }
  if (prompt.split("\n").some((l) => l.trim() === "skillscheck")) {
    reply([skillsCheck()]);
    return;
  }
  const first = prompt.trim().split(/\s+/)[0];
  // a side question (/btw): its first message carries "The question: ..."; the answer streams a few words
  const asked = /The question: ([^\n]*)/.exec(prompt);
  if (asked && /A side question, asked while you may be busy/.test(prompt)) {
    init();
    const mid = `m_aside_${process.pid}_${Date.now()}`;
    out({ type: "stream_event", event: { type: "message_start", message: { id: mid } } });
    const words = `Aside answer to ${asked[1].trim()} is short`.split(" ");
    for (const w of words) {
      out({
        type: "stream_event",
        event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `${w} ` } },
      });
      await new Promise((res) => setTimeout(res, 250));
    }
    const full = words.map((w) => `${w} `).join("");
    out({
      type: "assistant",
      message: {
        id: mid,
        content: [{ type: "text", text: full }],
        usage: { input_tokens: 9, output_tokens: words.length },
      },
    });
    out({
      type: "result",
      subtype: "success",
      is_error: false,
      result: full,
      session_id: session,
      usage: { input_tokens: 9, output_tokens: words.length },
    });
    return;
  }
  const holdLine = prompt
    .split("\n")
    .map(picked)
    .reverse()
    .find((l) => /^askhold\s+\d+/.test(l)); // the instruction may follow other lines the person's messages brought
  if (holdLine) {
    await askHold(holdLine);
    return;
  }
  // also as the last line: a second agent in a chat gets what was said before in front of it
  const slowLast = /^slow\s+\d+\s+\d+$/.test(lastLine);
  if (first === "slow" || slowLast) {
    await slow(slowLast ? lastLine : prompt.trim());
    return;
  }
  if (first === "steps") {
    steps();
    return;
  }
  if (first === "think") {
    await think(prompt.trim());
    return;
  }
  if (first === "flurry") {
    await flurry(prompt.trim());
    return;
  }
  switch (first) {
    case "hello":
      reply(["Hello", " from the fake engine."]);
      break;
    case "say":
      reply([
        prompt
          .trim()
          .split("\n")[0]
          .replace(/^say\s+/, ""),
      ]);
      break;
    case "envcheck": {
      const mcp = flag("--mcp-config") ?? "";
      const token = process.env.VYRE_MCP_TOKEN ?? "";
      const words = argv.join("\n");
      const heldKeys = KEYS.filter((k) => (process.env[k] ?? "") !== "");
      const argvHoldsKey = KEYS.some((k) => (process.env[k] ?? "") !== "" && words.includes(process.env[k]));
      reply([
        JSON.stringify({
          keys: heldKeys.map((k) => `${k}:${process.env[k].length}`),
          argvHoldsKey,
          mcpTokenInEnv: token !== "",
          mcpTokenInArgv: token !== "" && words.includes(token),
          mcpUrl: JSON.parse(mcp || "{}").mcpServers?.vyre?.url ?? null,
          mcpAuth: JSON.parse(mcp || "{}").mcpServers?.vyre?.headers?.Authorization ?? null,
          env: Object.keys(process.env).sort(),
        }),
      ]);
      break;
    }
    case "leak":
      process.stderr.write(`debug: using ${secret()}\n`);
      reply(["The key is ", secret(), " ok"]);
      break;
    case "die":
      process.stderr.write(`boom: the engine crashed with ${secret()}\n`);
      process.exit(3);
      break;
    case "send":
      await sendMail(prompt);
      break;
    case "tool":
      await callTool(prompt);
      break;
    case "authfail":
      init();
      out({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        result: "Invalid API key. Please run /login",
        session_id: session,
      });
      break;
    default:
      reply([prompt]);
  }
}

// With --replay-user-messages the real engine echoes each user message when it takes it up: at the start of its turn, or, for one that arrives mid-turn, when it folds it in at a step boundary.
const replay = (text) => {
  if (argv.includes("--replay-user-messages"))
    out({ type: "user", isReplay: true, message: { role: "user", content: [{ type: "text", text }] } });
};

// Persistent engine: one JSON user message per line on stdin, answered in order.
let buf = "";
let queue = Promise.resolve();
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  for (let at = buf.indexOf("\n"); at >= 0; at = buf.indexOf("\n")) {
    const line = buf.slice(0, at);
    buf = buf.slice(at + 1);
    if (line.trim() === "") continue;
    let prompt = "";
    try {
      const said = JSON.parse(line);
      // the /model rows, asked the way the SDK asks them (agent/src/drivers/cli/models.ts)
      if (said.type === "control_request" && said.request?.subtype === "initialize") {
        const models = [
          { value: "default", resolvedModel: "claude-newest-9" },
          { value: "newest", resolvedModel: "claude-newest-9", description: "Newest 9 · Best for hard work" },
        ];
        out({ type: "control_response", response: { subtype: "success", request_id: said.request_id, response: { models } } });
        continue;
      }
      prompt = said
        .message.content.map((c) => c.text ?? "")
        .join("\n");
    } catch {
      continue;
    }
    if (holding) {
      absorbed.push(withoutContext(prompt));
      replay(prompt);
      continue;
    }
    queue = queue.then(() => {
      replay(prompt);
      return run(prompt);
    });
  }
});
process.stdin.on("end", () => {
  queue.then(() => process.exit(0));
});
