// Anthropic Messages API, streaming. The stable system blocks and the tool list end in a cache marker; tool calls are completed here from input_json_delta pieces so the session sees whole calls.
import { operatorBlock, orderSystem, sortTools } from "./prefix.ts";
import type {
  CallRequest,
  Decoded,
  ModelInfo,
  ProviderAdapter,
  SseEvent,
  StreamDecoder,
  ToolCall,
  Usage,
  WireRequest,
} from "./types.ts";

const VERSION = "2023-06-01";

interface Block {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  source?: unknown;
}

function wireMessages(req: CallRequest): unknown[] {
  const out: unknown[] = [];
  let pendingResults: unknown[] = [];
  const flushResults = (): void => {
    if (pendingResults.length > 0) out.push({ role: "user", content: pendingResults });
    pendingResults = [];
  };
  for (const m of req.messages) {
    if (m.role === "tool") {
      // All results of one assistant step travel in a single user message, as the API requires.
      pendingResults.push({
        type: "tool_result",
        tool_use_id: m.callId,
        content:
          m.images && m.images.length > 0
            ? [
                { type: "text", text: m.content },
                ...m.images.map((i) => ({
                  type: "image",
                  source: { type: "base64", media_type: i.mediaType, data: i.data },
                })),
              ]
            : m.content,
        ...(m.ok ? {} : { is_error: true }),
      });
      continue;
    }
    flushResults();
    // pictures first, then the words that ask about them (Anthropic's own advice for image prompts)
    if (m.role === "user")
      out.push({
        role: "user",
        content: [
          ...(m.images ?? []).map((i) => ({
            type: "image",
            source: { type: "base64", media_type: i.mediaType, data: i.data },
          })),
          { type: "text", text: m.text },
        ],
      });
    else {
      const content: Block[] = [];
      if (m.text) content.push({ type: "text", text: m.text });
      for (const c of m.calls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.input } as Block);
      if (content.length === 0) content.push({ type: "text", text: "(no reply)" });
      out.push({ role: "assistant", content });
    }
  }
  flushResults();
  if (req.operator) placeOperator(out as WireMsg[], req.operator, takesSystemMessage(req.model), req.operatorTag);
  return out;
}

interface WireMsg {
  role: string;
  content: unknown;
}

/**
 * Models that accept a {"role":"system"} entry inside `messages` (checked against the API rules, 17 Dec 2026): Opus 4.8, Opus 5 and 5.5, Fable 5.x, Mythos 5.x, Sonnet 5.5, Haiku 5.5.
 * Not Sonnet 5 or anything older. A model not named here is off: it gets the text block instead.
 */
const SYSTEM_MESSAGE_MODELS: readonly RegExp[] = [
  /^claude-opus-(4-8|5|5-\d+)(-|$)/,
  /^claude-(fable|mythos)-5/,
  /^claude-sonnet-5-5(-|$)/,
  /^claude-haiku-5-5(-|$)/,
];
export const takesSystemMessage = (model: string): boolean => SYSTEM_MESSAGE_MODELS.some((re) => re.test(model));

/**
 * What changes from turn to turn goes at the end, so the system text, the tools and the conversation before it are the same bytes each turn. Placement rules of a system message in
 * `messages`: it follows a user message, is the last entry, and is never the first. Where the model does not take one, or the end of the conversation is not a user message, the words go as a
 * delimited text block at the end of the last user turn (a new user turn when there is none). Two in a row are one message. An operator message already in the list is never rewritten:
 * the log never holds one, each request builds its own.
 */
export function placeOperator(out: WireMsg[], operator: string, supported: boolean, tag = ""): void {
  const last = out[out.length - 1];
  if (supported && last && last.role === "user") {
    out.push({ role: "system", content: operator });
    return;
  }
  if (supported && last && last.role === "system") {
    last.content = `${String(last.content)}\n\n${operator}`;
    return;
  }
  const block = { type: "text", text: operatorBlock(operator, tag) };
  if (last && last.role === "user" && Array.isArray(last.content)) last.content = [...last.content, block];
  else out.push({ role: "user", content: [block] });
}

/**
 * Models that take `output_config.effort` (GA, no beta header): Opus 4.6 and later, Sonnet 4.6 and later, Fable, Mythos, and the 5.x Haiku. Older models refuse the field, so it is left out for them.
 * Vyre's four levels are the API's own (low, medium, high, max). Thinking is left as it is: turning it on would need the thinking blocks carried between tool steps.
 */
export const takesEffort = (model: string): boolean =>
  /^claude-(opus|sonnet)-(4-[6-9]|[5-9])|^claude-(fable|mythos)-|^claude-haiku-[5-9]/.test(model);

function request(req: CallRequest): WireRequest {
  const ordered = orderSystem(req.system);
  const lastStable = ordered.reduce((n, b, i) => (b.stable ? i : n), -1);
  const system = ordered.map((b, i) => ({
    type: "text",
    text: b.text,
    ...(i === lastStable ? { cache_control: { type: "ephemeral" } } : {}),
  }));
  const tools = sortTools(req.tools).map((t, i, all) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema ?? { type: "object", properties: {} },
    ...(i === all.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
  }));
  return {
    path: "/v1/messages",
    headers: { "content-type": "application/json", "anthropic-version": VERSION, accept: "text/event-stream" },
    body: {
      model: req.model,
      max_tokens: req.maxOutputTokens,
      stream: true,
      ...(system.length > 0 ? { system } : {}),
      ...(tools.length > 0 ? { tools, tool_choice: { type: "auto", disable_parallel_tool_use: false } } : {}),
      ...(req.effort !== undefined && takesEffort(req.model) ? { output_config: { effort: req.effort } } : {}),
      messages: wireMessages(req),
    },
  };
}

interface OpenBlock {
  kind: "text" | "thinking" | "tool";
  id: string;
  name: string;
  json: string;
}

function decoder(): StreamDecoder {
  const open = new Map<number, OpenBlock>();
  let stopReason: Extract<Decoded, { type: "stop" }>["reason"] = "other";
  let sawStop = false;

  const usageOf = (u: Record<string, unknown> | undefined): Partial<Usage> => {
    const o: Partial<Usage> = {};
    if (!u) return o;
    if (typeof u["input_tokens"] === "number") o.inputTokens = u["input_tokens"];
    if (typeof u["output_tokens"] === "number") o.outputTokens = u["output_tokens"];
    if (typeof u["cache_read_input_tokens"] === "number") o.cacheReadTokens = u["cache_read_input_tokens"];
    if (typeof u["cache_creation_input_tokens"] === "number") o.cacheWriteTokens = u["cache_creation_input_tokens"];
    return o;
  };
  const closeBlock = (index: number): Decoded[] => {
    const b = open.get(index);
    open.delete(index);
    if (!b || b.kind !== "tool") return [];
    let input: unknown = {};
    if (b.json.trim() !== "") {
      try {
        input = JSON.parse(b.json);
      } catch {
        return [
          {
            type: "error",
            status: 200,
            code: "provider.bad_response",
            message: `Tool call ${b.name} arrived with unreadable arguments.`,
          },
        ];
      }
    }
    const call: ToolCall = { id: b.id, name: b.name, input };
    return [{ type: "tool_call", call }];
  };

  return {
    push(ev: SseEvent): Decoded[] {
      if (ev.event === "ping") return [];
      let j: Record<string, any>;
      try {
        j = JSON.parse(ev.data) as Record<string, any>;
      } catch {
        return [];
      }
      switch (j["type"]) {
        case "message_start":
          return [{ type: "usage", usage: usageOf(j["message"]?.usage) }];
        case "content_block_start": {
          const cb = j["content_block"] as Record<string, any> | undefined;
          const index = Number(j["index"]);
          if (!cb) return [];
          if (cb["type"] === "tool_use")
            open.set(index, { kind: "tool", id: String(cb["id"]), name: String(cb["name"]), json: "" });
          else open.set(index, { kind: cb["type"] === "thinking" ? "thinking" : "text", id: "", name: "", json: "" });
          // A block may carry its first text right in the start event.
          return typeof cb["text"] === "string" && cb["text"] !== "" ? [{ type: "text", text: cb["text"] }] : [];
        }
        case "content_block_delta": {
          const d = j["delta"] as Record<string, any> | undefined;
          if (!d) return [];
          if (d["type"] === "text_delta") return [{ type: "text", text: String(d["text"] ?? "") }];
          if (d["type"] === "thinking_delta") return [{ type: "thinking", text: String(d["thinking"] ?? "") }];
          if (d["type"] === "input_json_delta") {
            const b = open.get(Number(j["index"]));
            if (b) b.json += String(d["partial_json"] ?? "");
          }
          return [];
        }
        case "content_block_stop":
          return closeBlock(Number(j["index"]));
        case "message_delta": {
          const reason = j["delta"]?.stop_reason as string | null | undefined;
          if (reason) {
            sawStop = true;
            stopReason =
              reason === "tool_use"
                ? "tool_use"
                : reason === "max_tokens"
                  ? "length"
                  : reason === "refusal"
                    ? "filtered"
                    : reason === "end_turn" || reason === "stop_sequence"
                      ? "end"
                      : "other";
          }
          return [{ type: "usage", usage: usageOf(j["usage"]) }];
        }
        case "message_stop":
          return [{ type: "stop", reason: sawStop ? stopReason : "end" }];
        case "error": {
          const e = j["error"] as Record<string, any> | undefined;
          return [
            {
              type: "error",
              status: 200,
              code: String(e?.["type"] ?? "error"),
              message: String(e?.["message"] ?? "The provider reported an error."),
            },
          ];
        }
        default:
          return [];
      }
    },
    end(): Decoded[] {
      const out: Decoded[] = [];
      for (const index of [...open.keys()]) out.push(...closeBlock(index));
      return out;
    },
  };
}

export const anthropic: ProviderAdapter = {
  id: "anthropic",
  defaultBase: "https://api.anthropic.com",
  defaultMaxOutput: 16_384,
  inputIncludesCache: false,
  images: true,
  modelName: (m) => (m.startsWith("anthropic/") ? m.slice("anthropic/".length) : m),
  request,
  decoder,
  modelsRequest: () => ({ path: "/v1/models?limit=100", headers: { "anthropic-version": VERSION } }),
  parseModels(json): ModelInfo[] {
    const rows =
      (json as { data?: Array<{ id?: unknown; display_name?: unknown; max_input_tokens?: unknown }> } | null)?.data ??
      [];
    return rows
      .filter((r) => typeof r.id === "string")
      .map((r) => ({
        id: String(r.id),
        ...(typeof r.display_name === "string" ? { label: r.display_name } : {}),
        ...(typeof r.max_input_tokens === "number" && r.max_input_tokens > 0
          ? { contextTokens: r.max_input_tokens }
          : {}),
      }));
  },
};
