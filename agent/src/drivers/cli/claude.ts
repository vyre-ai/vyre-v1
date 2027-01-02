// Claude Code headless (ARCH 6.6): `claude -p --input-format stream-json --output-format stream-json --include-partial-messages`. One process serves many turns: a user message is a JSON line on
// stdin, the answer is a run of event lines ending in a `result` line. Grok Build's headless mode speaks the same event schema (grok.ts), so the decoder is shared.
//
// Event lines read here (Claude Code 2.x):
//   system/init       session_id, mcp_servers [{name, status}]
//   stream_event      Anthropic stream events: message_start, content_block_start, content_block_delta (text_delta, thinking_delta, input_json_delta), message_delta
//   assistant         a whole message: content blocks text, thinking, tool_use, and usage
//   user              tool_result blocks (the CLI ran the tool, through MCP or one of its own)
//   result            subtype success | error_*, is_error, result, session_id, usage
//   rate_limit_event  rate_limit_info {status allowed | allowed_warning | rejected, resetsAt (epoch seconds), rateLimitType five_hour | seven_day | ..., utilization (a fraction, when the engine says it)}
//   system/compact_boundary  compact_metadata {trigger manual | auto, pre_tokens, post_tokens (optional)}: the context was compacted
// CHECKED against the Claude Code 2.1.316 binary (its strings, not a live run): /compact is a local command with supportsNonInteractive true and argumentHint "<optional custom summarization
// instructions>", so `/compact <what to keep>` sent as a user message on stdin compacts with those instructions; `--resume <id>` of a session that is not there says "No conversation found with session ID: <id>".
// With partial messages on, the text of a message arrives twice: as deltas and again in its `assistant` line. The deltas are the ones passed on; the whole message only fills in when no delta
// was seen for it (an older CLI, or partial messages off).
import { realClock } from "../../../../kernel/src/clock/index.ts";
import { timed } from "../../speed.ts";
import { builtinNames } from "../../tools/builtins.ts";
import { testLines } from "./test-lines.ts";
import { arr, num, obj, parseLine, str } from "./json.ts";
import { toolDetail } from "./detail.ts";
import { calledInput, calledTool } from "../../../../lib/tool-said.ts";
import { canonical, shortHash } from "../../tools/fill.ts";
import { classifyCli } from "./errors.ts";
import { redact } from "../../transcript/sanitize.ts";
import { claudeSettings } from "./hooks-config.ts";
import type { Json } from "./json.ts";
import type { Effort } from "../../turn-engine/types.ts";
import type { CliAdapter, CliDecoder, CliEvent, CommandOptions, NativePlugins } from "./types.ts";
import { TOKEN_ENV } from "./types.ts";

interface Tally {
  input: number;
  output: number;
}

/** A count the engine put in its usage, or nothing when it left the field out: "not reported" stays apart from 0. */
const given = (u: Json | null, key: string): number | undefined =>
  u && typeof u[key] === "number" && Number.isFinite(u[key]) ? (u[key] as number) : undefined;

function tallyOf(u: Json | null): Tally {
  if (!u) return { input: 0, output: 0 };
  return {
    input: num(u["input_tokens"]) + num(u["cache_read_input_tokens"]) + num(u["cache_creation_input_tokens"]),
    output: num(u["output_tokens"]),
  };
}

/** The MCP server block the CLI is started with. The token is the environment variable's, expanded by the CLI: the command line holds only its name. */
export function mcpConfigJson(
  url: string,
  stdio?: { command: string; args: readonly string[] },
  plugins?: NativePlugins,
): string {
  const extra = Object.fromEntries(
    Object.entries(plugins?.mcpServers ?? {}).map(([name, m]) => [
      `plugin_${name}`,
      { type: "stdio", command: m.command, args: [...m.args], env: { ...m.env } },
    ]),
  );
  const cfg = JSON.parse(base(url, stdio)) as { mcpServers: Record<string, unknown> };
  return JSON.stringify({ mcpServers: { ...cfg.mcpServers, ...extra } });
}
// alwaysLoad: Claude Code otherwise hides MCP tools behind a search of its own whenever its own tools are on. Vyre already keeps its list short (https://code.claude.com/docs/en/mcp#scale-with-mcp-tool-search, read 26 Dec 2026).
function base(url: string, stdio?: { command: string; args: readonly string[] }): string {
  // Through a sandbox's socket the CLI starts the shim as a stdio server; the token reaches it by name from the environment, as with the URL form.
  if (stdio)
    return JSON.stringify({
      mcpServers: {
        vyre: {
          type: "stdio",
          command: stdio.command,
          args: [...stdio.args],
          env: { [TOKEN_ENV]: "${" + TOKEN_ENV + "}" },
          alwaysLoad: true,
        },
      },
    });
  return JSON.stringify({
    mcpServers: {
      vyre: { type: "http", url, headers: { Authorization: "Bearer ${" + TOKEN_ENV + "}" }, alwaysLoad: true },
    },
  });
}

/**
 * A subscription limit window as the engine reported it. five_hour is the session, seven_day the week (the per-model weekly windows are not the week and are left out).
 * The share used is what the engine says (utilization, a fraction of 1) or 100 when it says the window is rejected; a line that says neither gives nothing, never a guess.
 */
export function limitsOf(info: Json | null): CliEvent[] {
  if (!info) return [];
  const type = str(info["rateLimitType"]);
  const window = type === "five_hour" ? "session" : type === "seven_day" ? "week" : null;
  if (!window) return [];
  const u = info["utilization"];
  let pct: number | null = null;
  if (typeof u === "number" && Number.isFinite(u) && u >= 0) pct = u <= 1 ? u * 100 : u;
  else if (str(info["status"]) === "rejected") pct = 100;
  if (pct === null) return [];
  const at = info["resetsAt"];
  return [
    {
      type: "limits",
      window,
      pct: Math.min(100, Math.round(pct * 10) / 10),
      ...(typeof at === "number" && Number.isFinite(at) && at > 0 ? { resetsAt: Math.round(at * 1000) } : {}),
    },
  ];
}

const USE_TOOL = /^mcp__vyre__use_tool$/;

/** `tick` is a monotonic clock in ms, for timing what the model writes. */
export function createClaudeDecoder(tick: () => number = () => realClock.monotonic?.() ?? realClock.now()): CliDecoder {
  /** When the main agent's request now streaming began. */
  let writingSince: number | null = null;
  const streamed = new Set<string>();
  const called = new Set<string>();
  /** The calls that start a subagent (Agent, Task): their result is the subagent's answer, and the lines that carry them as `parent` are the subagent's own work. */
  const subagents = new Set<string>();
  /** What each call of this process is (its tool, what it touches, and whether the model asked for it to run in the background): kept across turns, because a background task ends in a later one. */
  const calls = new Map<string, { name: string; background: boolean; detail: string; mark: string; input: unknown }>();
  /** The engine's id for a background task, and the call that started it (and back): a later line names one or the other. */
  const taskCall = new Map<string, string>();
  const perMessage = new Map<string, Tally>();
  let current = "";
  let sawText = false;
  /** The engine's message that wrote the last words of the turn: words of a later message are a new paragraph, never the end of the sentence before (a helper's end comes between two messages with no tool step of the lead's own). */
  let wroteIn = "";
  const words = (message: string, text: string): string => {
    const apart = wroteIn !== "" && message !== wroteIn && !/^\s/.test(text);
    wroteIn = message;
    return apart ? `\n\n${text}` : text;
  };
  /** The block the last thought came from: the next block is a paragraph of its own, so two summaries never run into one word. */
  let thoughtIn = "";
  const thought = (block: string, text: string): string => {
    const apart = thoughtIn !== "" && block !== thoughtIn && !/^\s/.test(text);
    thoughtIn = block;
    return apart ? `\n\n${text}` : text;
  };
  let sid = "";
  /** What the program wrote in its own name this turn (the model "<synthetic>": a full plan, a refused request). Not the agent's words: a failure says it, and a turn with no other words has it as its answer. */
  let ownWords = "";
  /** The windows the program said are full, and when each is free again (epoch ms). It may say so once and refuse more than one turn, so it is kept until a line says that window is open. */
  const fullUntil = new Map<string, number>();
  /** The model the engine says it ran on (the init line, then each message): a chat that picked none runs on the engine's own default, and this is the only place its name is. */
  let model = "";
  /** What the latest request of the turn sent (fresh and cached): the size of the context as the model last saw it. The result line's totals add every request of the turn together. */
  let lastContext = 0;
  const subSaid = new Set<string>();
  const subUsed = new Set<string>();
  const sawModel = (m: string): void => {
    if (m !== "" && !m.startsWith("<")) model = m;
  };
  /** The session id, once per change: the init line and the result line both carry it. */
  const session = (id: string): CliEvent[] => (id !== "" && id !== sid ? ((sid = id), [{ type: "session", id }]) : []);

  /** What a subagent returned: the text of its call's result, redacted and cut. */
  function answer(content: unknown): string {
    const text = (
      typeof content === "string"
        ? content
        : arr(content)
            .map((p) => str(obj(p)?.["text"]))
            .join("\n")
    ).trim();
    const clean = redact(text).text.trim();
    return clean.length > 1500 ? `${clean.slice(0, 1499)}…` : clean;
  }

  /** Lines a subagent wrote carry the id of the call that started it (parent_tool_use_id). Its words and its usage are not the main agent's: only its tool calls are told, tagged with that call. */
  function onStream(ev: Json, parent: string): CliEvent[] {
    switch (str(ev["type"])) {
      case "message_start": {
        // a subagent's message is not the one the main text is streaming: `current` stays the main agent's
        if (parent !== "") return [];
        const m = obj(ev["message"]);
        current = str(m?.["id"]);
        writingSince = tick();
        return [];
      }
      case "content_block_start": {
        const b = obj(ev["content_block"]);
        // use_tool's real name is in its input, which has not arrived yet: the whole message tells this call
        if (b && str(b["type"]) === "tool_use" && str(b["id"]) !== "" && !called.has(str(b["id"])) && !USE_TOOL.test(str(b["name"]))) {
          called.add(str(b["id"]));
          if (/^(Agent|Task)$/.test(str(b["name"]))) subagents.add(str(b["id"]));
          return [
            {
              type: "tool",
              phase: "call",
              id: str(b["id"]),
              name: str(b["name"]),
              ...(parent !== "" ? { parent } : {}),
            },
          ];
        }
        return [];
      }
      case "content_block_delta": {
        const d = obj(ev["delta"]);
        if (!d || parent !== "") return [];
        const t = str(d["type"]);
        if (t === "text_delta" && str(d["text"]) !== "") {
          streamed.add(current);
          sawText = true;
          return [{ type: "text", text: words(current, str(d["text"])) }];
        }
        if (t === "thinking_delta" && str(d["thinking"]) !== "") {
          streamed.add(current);
          return [{ type: "thinking", text: thought(`${current}:${String(ev["index"])}`, str(d["thinking"])) }];
        }
        return [];
      }
      case "message_delta": {
        if (parent !== "" || writingSince === null) return [];
        const speed = timed(num(obj(ev["usage"])?.["output_tokens"]), tick() - writingSince);
        writingSince = null;
        return speed ? [{ type: "speed", ...speed }] : [];
      }
      default:
        return [];
    }
  }

  function onAssistant(j: Json, parent: string): CliEvent[] {
    const m = obj(j["message"]);
    if (!m) return [];
    const id = str(m["id"]);
    if (parent === "" && str(m["model"]) === "<synthetic>") {
      ownWords = arr(m["content"]).map((p) => str(obj(p)?.["text"])).filter((t) => t !== "").join("\n") || ownWords;
      return [];
    }
    if (parent === "") sawModel(str(m["model"]));
    const tally = tallyOf(obj(m["usage"]));
    // the size of the main agent's context is its own: a subagent's request is a different, smaller context
    if (tally.input > 0 && parent === "") lastContext = tally.input;
    if (parent === "") perMessage.set(id, tally); // a subagent's usage is not the main reply's
    const out: CliEvent[] = [];
    // ...but it is the subagent's own: told once per message, so its row can say what it cost
    if (parent !== "" && id !== "" && (tally.input > 0 || tally.output > 0) && !subUsed.has(id)) {
      subUsed.add(id);
      const u = obj(m["usage"]);
      out.push({
        type: "tool",
        phase: "usage",
        id,
        parent,
        inputTokens: tally.input,
        outputTokens: tally.output,
        ...(num(u?.["cache_read_input_tokens"]) > 0 ? { cacheReadTokens: num(u?.["cache_read_input_tokens"]) } : {}),
        ...(str(m["model"]) !== "" && !str(m["model"]).startsWith("<") ? { model: str(m["model"]) } : {}),
      });
    }
    for (const raw of arr(m["content"])) {
      const b = obj(raw);
      if (!b) continue;
      const t = str(b["type"]);
      if (parent !== "" && t === "text" && str(b["text"]) !== "") {
        // a subagent's words are its own record: told with the call that started it, redacted and cut, once per message
        const key = `${id}:${str(b["text"])}`;
        if (!subSaid.has(key)) {
          subSaid.add(key);
          const text = redact(str(b["text"])).text.trim();
          if (text !== "")
            out.push({
              type: "tool",
              phase: "said",
              id,
              parent,
              text: text.length > 1500 ? `${text.slice(0, 1499)}…` : text,
            });
        }
        continue;
      }
      if (parent !== "" && t !== "tool_use") continue;
      if (t === "text" && str(b["text"]) !== "" && !streamed.has(id)) {
        sawText = true;
        out.push({ type: "text", text: words(id, str(b["text"])) });
      } else if (t === "thinking" && str(b["thinking"]) !== "" && !streamed.has(id))
        out.push({ type: "thinking", text: thought(`${id}:${out.length}`, str(b["thinking"])) });
      else if (t === "tool_use" && str(b["id"]) !== "") {
        if (/^(Agent|Task)$/.test(str(b["name"]))) subagents.add(str(b["id"]));
        const name = calledTool(str(b["name"]), b["input"]);
        if (!called.has(str(b["id"]))) {
          called.add(str(b["id"]));
          out.push({
            type: "tool",
            phase: "call",
            id: str(b["id"]),
            name,
            ...(name !== str(b["name"]) ? { wrapped: true } : {}),
            ...(parent !== "" ? { parent } : {}),
          });
        }
        // the whole message carries the call's input (the streamed start does not): what it touches, in safe words only
        const detail = toolDetail(name, b["input"]);
        calls.set(str(b["id"]), {
          name,
          background: obj(b["input"])?.["run_in_background"] === true,
          detail,
          mark: shortHash(canonical(b["input"])),
          input: calledInput(str(b["name"]), b["input"]),
        });
        if (detail !== "")
          out.push({ type: "tool", phase: "input", id: str(b["id"]), detail, ...(parent !== "" ? { parent } : {}) });
      }
    }
    return out;
  }

  /** A tool result's test-run summary lines (a string, or a list of text parts). */
  /** How long the words of a tool's answer are, all of them: what the model reads, not the short end that is shown. */
const readOf = (content: unknown): number =>
  typeof content === "string" ? content.length : arr(content).reduce<number>((n, c) => n + str(obj(c)?.["text"]).length, 0);

function tail(content: unknown): string {
    return testLines(
      typeof content === "string"
        ? content
        : arr(content)
            .map((p) => str(obj(p)?.["text"]))
            .join("\n"),
    );
  }

  function onUser(j: Json, parent: string): CliEvent[] {
    const m = obj(j["message"]);
    const out: CliEvent[] = [];
    // With --replay-user-messages the engine echoes each message we wrote when it takes it up: that is when it was read, mid-turn at a step boundary or as the start of the next turn.
    if (j["isReplay"] === true && parent === "") out.push({ type: "read" });
    for (const raw of arr(m?.["content"])) {
      const b = obj(raw);
      if (b && str(b["type"]) === "tool_result" && str(b["tool_use_id"]) !== "") {
        const launch =
          b["is_error"] === true ? null : launchOf(str(b["tool_use_id"]), b["content"], j["tool_use_result"]);
        if (launch !== null) {
          // the call only STARTED work that goes on after it: its text ("Async agent launched successfully.") is not an answer and not shown; its end is a later `task` line
          if (launch.taskId !== "") taskCall.set(launch.taskId, str(b["tool_use_id"]));
          const c = calls.get(str(b["tool_use_id"]));
          out.push({
            type: "tool",
            phase: "result",
            id: str(b["tool_use_id"]),
            ok: true,
            launched: true,
            ...(c ? { mark: c.mark } : {}),
            ...(c?.name ? { name: c.name } : {}),
            ...(c?.detail ? { detail: c.detail } : {}),
            ...(parent !== "" ? { parent } : {}),
          });
          continue;
        }
        const mark = calls.get(str(b["tool_use_id"]))?.mark;
        out.push({
          type: "tool",
          phase: "result",
          id: str(b["tool_use_id"]),
          ok: b["is_error"] !== true,
          ...(mark ? { mark } : {}),
          ...(tail(b["content"]) !== "" ? { output: tail(b["content"]) } : {}),
          ...(parent === "" && readOf(b["content"]) > 0 ? { chars: readOf(b["content"]) } : {}),
          ...(parent !== "" ? { parent } : {}),
          ...(subagents.has(str(b["tool_use_id"])) && answer(b["content"]) !== ""
            ? { result: answer(b["content"]) }
            : {}),
        });
      }
    }
    return out;
  }

  /**
   * A tool result that says the work was only STARTED. The engine's own shapes: a helper started with run_in_background answers "Async agent launched successfully." (its tool_use_result says
   * status async_launched, with the agent's id); a shell job started in the background answers "Command running in background with ID: <id>". Null for any other result. Only the calls this process
   * made (a helper call or a shell call) are looked at.
   */
  function launchOf(callId: string, content: unknown, meta: unknown): { taskId: string } | null {
    const c = calls.get(callId);
    const isAgent = subagents.has(callId) || (c !== undefined && /^(Agent|Task)$/.test(c.name));
    const isShell = c !== undefined && /^(Bash|PowerShell)$/.test(c.name);
    if (!isAgent && !isShell) return null;
    const m = obj(meta);
    const text = (
      typeof content === "string"
        ? content
        : arr(content)
            .map((p) => str(obj(p)?.["text"]))
            .join("\n")
    ).trim();
    const asyncAgent =
      isAgent &&
      (/^Async agent launched/i.test(text) || str(m?.["status"]) === "async_launched" || m?.["isAsync"] === true);
    const asyncShell =
      isShell &&
      (/running in background/i.test(text) || (c?.background === true && /background/i.test(text))) &&
      m?.["interrupted"] !== true;
    if (!asyncAgent && !asyncShell) return null;
    const taskId =
      str(m?.["agentId"]) ||
      str(m?.["backgroundTaskId"]) ||
      str(m?.["task_id"]) ||
      /agentId:\s*([\w-]+)/i.exec(text)?.[1] ||
      /\bID:\s*([\w-]+)/i.exec(text)?.[1] ||
      "";
    return { taskId };
  }

  /** The step a background task is on, in plain words, from what the engine told of it. Never the launch tool's text. */
  const STEP_WORDS: Readonly<Record<string, string>> = {
    Read: "Reading files",
    Grep: "Searching files",
    Glob: "Searching files",
    Bash: "Running a command",
    WebSearch: "Searching the web",
    WebFetch: "Reading a page",
    Edit: "Editing files",
    MultiEdit: "Editing files",
    Write: "Writing a file",
  };
  function plain(text: string, max: number): string {
    const clean = redact(text).text.replace(/\s+/g, " ").trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
  }
  /** system/task_started, task_progress, task_notification: a background task, at any time (during the turn that started it or long after). */
  function onTask(j: Json): CliEvent[] {
    const kind = str(j["subtype"]);
    const taskId = str(j["task_id"]);
    const given = str(j["tool_use_id"]);
    if (taskId === "" && given === "") return [];
    if (given !== "" && taskId !== "") taskCall.set(taskId, given);
    const id = given || taskCall.get(taskId) || taskId;
    if (kind === "task_started") {
      const text = plain(str(j["description"]), 80);
      return [{ type: "task", state: "start", id, taskId, ...(text !== "" ? { text } : {}) }];
    }
    if (kind === "task_progress") {
      const text =
        plain(str(j["summary"]), 120) ||
        plain(str(j["description"]), 120) ||
        (STEP_WORDS[str(j["last_tool_name"])] ?? "");
      return text !== "" ? [{ type: "task", state: "progress", id, taskId, text }] : [];
    }
    if (kind === "task_notification") {
      const status = str(j["status"]);
      const text = plain(str(j["summary"]), 1500);
      return [
        {
          type: "task",
          state: "end",
          id,
          taskId,
          ok: status === "completed",
          ...(status === "stopped" || status === "killed" ? { stopped: true } : {}),
          ...(text !== "" ? { text } : {}),
        },
      ];
    }
    return [];
  }

  function onResult(j: Json): CliEvent[] {
    const out: CliEvent[] = [];
    out.push(...session(str(j["session_id"])));
    const failed = j["is_error"] === true || str(j["subtype"]).startsWith("error");
    const text = str(j["result"]);
    const own = ownWords;
    ownWords = "";
    if (!failed && !sawText && (text || own) !== "") out.push({ type: "text", text: text || own });
    const u = obj(j["usage"]);
    let total = tallyOf(u);
    if (!u) {
      total = { input: 0, output: 0 };
      for (const t of perMessage.values()) {
        total.input += t.input;
        total.output += t.output;
      }
    }
    // the result line's own split and the dollar figure Claude Code priced the turn at (for a sign-in it is what the API would have charged, which the turn record does not bill)
    const cacheRead = given(u, "cache_read_input_tokens"),
      cacheWrite = given(u, "cache_creation_input_tokens"),
      costUsd = given(j, "total_cost_usd");
    // the result line names every model the turn used; a turn that used one is that model
    const used = Object.keys(obj(j["modelUsage"]) ?? {}).filter((k) => !k.startsWith("<"));
    if (used.length === 1) model = used[0]!;
    // the window Claude Code itself holds for that model (modelUsage.<model>.contextWindow): the figure the meter and compaction size against
    const usage1 = used.length === 1 ? obj(obj(j["modelUsage"])?.[used[0]!]) : null;
    const window =
      usage1 && typeof usage1["contextWindow"] === "number" && usage1["contextWindow"] > 0
        ? usage1["contextWindow"]
        : undefined;
    if (total.input > 0 || total.output > 0) {
      out.push({
        type: "usage",
        inputTokens: total.input,
        outputTokens: total.output,
        ...(model !== "" ? { model } : {}),
        ...(lastContext > 0 ? { contextTokens: lastContext } : {}),
        ...(window !== undefined ? { contextWindow: window } : {}),
        ...(cacheRead !== undefined ? { cacheReadTokens: cacheRead } : {}),
        ...(cacheWrite !== undefined ? { cacheWriteTokens: cacheWrite } : {}),
        ...(costUsd !== undefined ? { costUsd } : {}),
      });
    }
    streamed.clear();
    called.clear();
    subagents.clear();
    perMessage.clear();
    current = "";
    thoughtIn = "";
    wroteIn = ""; // a warm engine's next turn is a new reply: its first words follow no earlier words
    sawText = false;
    lastContext = 0;
    if (!failed) {
      out.push({ type: "end" });
      return out;
    }
    const subtype = str(j["subtype"]);
    // Claude Code 2.1 gives the reason in `errors` and leaves the result text out when it could not run the turn at all (a saved chat that is gone, seen on 2.1.358)
    // `startup_failure_reason` is its fixed word for that, the sentence may change: the word is put in the sentence errors.ts knows (sessionGone)
    const gone =
      str(j["startup_failure_reason"]) === "resume_target_not_found" ? ["No conversation found with session ID"] : [];
    const reasons = [...gone, ...arr(j["errors"]).map(str)].filter((e) => e !== "").join("\n");
    const code = subtype === "error_max_turns" ? "engine.step_limit" : undefined;
    const message = text || reasons || own || subtype || "the engine reported an error";
    const limited = fullUntil.size > 0 && classifyCli(message) === "provider.rate_limited";
    out.push({
      type: "end",
      error: { ...(code ? { code } : {}), message, ...(limited ? { resetsAt: Math.max(...fullUntil.values()) } : {}) },
    });
    return out;
  }

  return {
    inputOf: (id) => calls.get(id)?.input,
    push(line) {
      const j = parseLine(line);
      if (!j) return [];
      switch (str(j["type"])) {
        case "system": {
          // the engine compacted its context (asked with /compact, or by itself near the window's end): how many tokens it held before, and after when it says
          if (str(j["subtype"]) === "compact_boundary") {
            const m = obj(j["compact_metadata"]);
            const pre = num(m?.["pre_tokens"]),
              post = num(m?.["post_tokens"]);
            return [{ type: "compacted", ...(pre > 0 ? { before: pre } : {}), ...(post > 0 ? { after: post } : {}) }];
          }
          if (/^task_(started|progress|notification)$/.test(str(j["subtype"]))) return onTask(j);
          if (str(j["subtype"]) !== "init") return [];
          sawModel(str(j["model"]));
          const out: CliEvent[] = session(str(j["session_id"]));
          for (const raw of arr(j["mcp_servers"])) {
            const s = obj(raw);
            if (!s) continue;
            const name = str(s["name"]);
            const status = str(s["status"]);
            // a chat folder's own tool server (folder-brings.ts): the turn goes on without it, and the person is told
            if (name.startsWith("folder_") && (status === "failed" || status === "needs-auth"))
              out.push({ type: "mcp", status: "failed", detail: status, server: name.slice("folder_".length) });
            if (name !== "vyre") continue;
            if (status === "connected") out.push({ type: "mcp", status: "ok" });
            else if (status === "failed" || status === "needs-auth" || status === "disabled")
              out.push({ type: "mcp", status: "failed", detail: status });
          }
          return out;
        }
        case "stream_event": {
          const ev = obj(j["event"]);
          return ev ? onStream(ev, str(j["parent_tool_use_id"])) : [];
        }
        case "assistant":
          return onAssistant(j, str(j["parent_tool_use_id"]));
        case "user":
          return onUser(j, str(j["parent_tool_use_id"]));
        case "result":
          return onResult(j);
        case "rate_limit_event": {
          const info = obj(j["rate_limit_info"]);
          const at = num(info?.["resetsAt"]);
          const which = str(info?.["rateLimitType"]);
          if (str(info?.["status"]) === "rejected" && at > 0) fullUntil.set(which, Math.round(at * 1000));
          else fullUntil.delete(which);
          return limitsOf(info);
        }
        default:
          return [];
      }
    },
    finish: () => [],
  };
}

const MODELS = [
  { id: "opus", label: "Claude Opus" },
  { id: "sonnet", label: "Claude Sonnet" },
  { id: "haiku", label: "Claude Haiku" },
] as const;

/** The CLI's own file and shell tools a granted work folder turns on. The sandbox is the wall; this only says what the CLI may ask for inside it. */
export const WORK_FOLDER_TOOLS: readonly string[] = ["Read", "Edit", "Write", "Glob", "Grep", "Bash"];
/** The ones that change nothing. Ask first and Plan allow these alone: a headless CLI cannot stop to ask, so a tool that would prompt is withheld and the model asks the person in the chat. */
export const READ_ONLY_FOLDER_TOOLS: readonly string[] = ["Read", "Glob", "Grep"];

/**
 * The chat mode as Claude Code's own `--permission-mode` (checked against `claude --help`, 2.1.314: acceptEdits, auto, bypassPermissions, manual, dontAsk, plan; "default" is still accepted as manual):
 * Ask first is default, Auto is acceptEdits with every folder tool allowed by name (so none prompts), Plan is plan. No mode (a step, a one-shot job) keeps the older rule, where only plan mode is told apart.
 */
export function claudePermission(o: Pick<CommandOptions, "mode" | "planMode">): "default" | "acceptEdits" | "plan" {
  const mode = o.mode ?? (o.planMode ? "plan" : undefined);
  return mode === "plan" ? "plan" : mode === "auto" || mode === "never" ? "acceptEdits" : "default";
}
/** Claude Code takes the four efforts under the same names (`--effort`: low, medium, high, xhigh, max). */
export const claudeEffort = (e: Effort | null | undefined): string | null => (e === undefined || e === null ? null : e);

/**
 * The leanest Claude Code call (a memory learning pass): its own short system prompt instead of Claude Code's, no tools, no MCP server, no settings and so no CLAUDE.md (`--setting-sources ""`),
 * no skills or slash commands, nothing saved to resume. CHECKED against Claude Code 2.1.316 with a recording endpoint: about 1,000 characters (some 300 tokens) besides our system prompt and
 * message, against 9,000 of system prompt alone without these flags and more again with a CLAUDE.md. Not --bare: it reads only ANTHROPIC_API_KEY and would refuse a subscription sign-in.
 */
export function claudeLean(o: Pick<CommandOptions, "model" | "system">): string[] {
  return [
    "claude",
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--replay-user-messages",
    "--strict-mcp-config",
    "--tools",
    "",
    "--setting-sources",
    "",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--permission-mode",
    "default",
    ...(o.model !== null ? ["--model", o.model] : []),
    "--system-prompt",
    o.system ?? "",
  ];
}

export const claudeCode: CliAdapter = {
  id: "claude_code",
  bin: "claude",
  persistent: true,
  steers: true,
  // `--append-system-prompt` alone loses to the prompt the session recorded (checked with the real 2.1.358; `--settings` does not take this)
  opening: `${JSON.stringify({ type: "control_request", request_id: "vyre-opening", request: { subtype: "initialize", systemPromptSnapshot: false } })}\n`,
  models: MODELS,
  // Claude Code would publish a page to claude.ai, outside the team: artifact_publish is the one way here
  // No setting source is loaded (see command), which also drops the CLAUDE.md of added folders unless this asks for them. CHECKED with the real 2.1.358.
  // One tool search, Vyre's: Claude Code's own ToolSearch otherwise hid plugin MCP tools and some of its built-ins. CHECKED with the real 2.1.358 and a recording endpoint.
  env: () => ({ CLAUDE_CODE_DISABLE_ARTIFACT: "1", CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1", ENABLE_TOOL_SEARCH: "false" }),
  command(o: CommandOptions) {
    if (o.lean === true) return claudeLean(o);
    const tools = o.noTools !== true;
    // Only a chat mode narrows the folder tools; the older planMode flag alone changes the permission mode and nothing else, as before.
    const folderTools = o.mode === "ask" || o.mode === "plan" ? READ_ONLY_FOLDER_TOOLS : WORK_FOLDER_TOOLS;
    // A chat folder's own tool server (folder_, folder-brings.ts) is a program Vyre cannot ask about call by call, and starting it already runs the folder's files: on Ask first and Plan it is not handed over
    const auto = claudePermission(o) === "acceptEdits";
    const plugins = o.plugins && { ...o.plugins, mcpServers: Object.fromEntries(Object.entries(o.plugins.mcpServers).filter(([n]) => auto || !n.startsWith("folder_"))) };
    // WebSearch runs on the vendor's side. WebFetch goes out through the sandbox's wall, which applies the Space's internet setting (owner ruling 3 Nov: anything public by default); under
    // "Only the AI providers" the wall refuses the page and the tool says so.
    // Skill opens one of the skills Vyre wrote for this chat or a plugin brought: it only reads instructions, so every mode allows it; what the skill then does goes through the other tools
    const allowed = tools
      ? [
          "mcp__vyre__*",
          "WebSearch",
          "WebFetch",
          ...Object.keys(plugins?.mcpServers ?? {}).map((n) => `mcp__plugin_${n}__*`),
          ...(o.workFolder !== null ? [...folderTools, "Skill"] : []),
        ]
      : [];
    const effort = claudeEffort(o.effort);
    return [
      "claude",
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--replay-user-messages",
      ...(tools ? ["--mcp-config", mcpConfigJson(o.mcpUrl, o.mcpStdio, plugins)] : []),
      "--strict-mcp-config",
      // The work folder can carry .claude/settings.json that sends the sign-in to another server, runs a command or switches Vyre's checks off, and `-p` obeys it without asking whether the folder is
      // trusted. A program the agent runs can write one too, in Vyre's own work folder as well as in a person's.
      "--setting-sources",
      "",
      // the hooks layer reaches the CLI's own built-in tools and subagents (hooks-config.ts)
      "--settings",
      claudeSettings(tools ? o.mcpStdio : null),
      // installed plugins load natively: their commands, skills and agents come from the plugin folder in the work folder
      ...(tools ? (o.plugins?.dirs ?? []).flatMap((d) => ["--plugin-dir", d]) : []),
      "--permission-mode",
      claudePermission(o),
      ...(allowed.length > 0 ? ["--allowedTools", ...allowed] : []),
      // A chat on the person's computer runs Vyre's tools only: the CLI's own tools are switched off unless a work folder was granted. A session with noTools has neither.
      ...(tools && o.workFolder !== null ? ["--add-dir", o.workFolder] : ["--tools", ""]),
      // a deny rule wins over the allow list above, in the engine's own helpers too
      ...(tools && o.builtinsOff?.length ? ["--disallowedTools", ...builtinNames("claude_code", o.builtinsOff)] : []),
      ...(o.model !== null ? ["--model", o.model] : []),
      ...(effort !== null ? ["--effort", effort] : []),
      ...(o.resume !== null ? ["--resume", o.resume] : []),
      ...(o.system !== null && o.system !== "" ? ["--append-system-prompt", o.system] : []),
    ];
  },
  encode: (prompt) =>
    JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: prompt }] } }) + "\n",
  // a slash command is one line: what to keep is folded onto it
  compactCommand: (keep) => {
    const k = keep.replace(/\s+/g, " ").trim();
    return k === "" ? "/compact" : `/compact ${k}`;
  },
  decoder: () => createClaudeDecoder(),
};
