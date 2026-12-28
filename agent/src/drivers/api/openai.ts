// Chat Completions streaming: one adapter for OpenAI, OpenRouter and xAI (and, with a base address, OpenAI-compatible endpoints such as OpenCode Go or a local model).
import { OPENCODE_SESSION, isOpencode, vyreUserAgent } from "../../../../lib/user-agent.ts";
import { operatorBlock, orderSystem, sortTools } from "./prefix.ts";
import type {
  CallRequest,
  Decoded,
  ModelInfo,
  ProviderAdapter,
  ApiId,
  SseEvent,
  StreamDecoder,
  ToolCall,
  Usage,
  WireRequest,
  ImagePart,
} from "./types.ts";

export interface CompatOptions {
  id: ApiId;
  base: string;
  /** OpenAI wants max_completion_tokens (o-series and gpt-5 refuse max_tokens); the others take max_tokens. */
  tokenField: "max_completion_tokens" | "max_tokens";
  /** OpenAI: send the prefix hash as prompt_cache_key so a resumed chat lands on the machine that holds its prefix. */
  cacheKey: boolean;
  /** OpenRouter: ask for cost in the usage chunk, refuse training on the prompt, and mark the Anthropic prefix. */
  router: boolean;
  /** Send parallel_tool_calls: true with the tools, so the model may ask for several independent calls in one step. */
  parallelCalls?: boolean;
  /** The endpoint takes pictures as image_url parts (OpenAI, OpenRouter, xAI). A local or custom server, and OpenCode Go, are sent words only. */
  images?: boolean;
  /** Keep only these model ids in the model list. */
  modelFilter?: RegExp;
  defaultMaxOutput: number;
  /** Where the model list is read when it is not `<base>/models`. */
  modelsUrl?: string;
  /**
   * OpenCode Go: every request (chat and models) carries `user-agent: vyre/<version>`, and a chat carries `x-opencode-session`, a stable id of the conversation. Without both the
   * provider answers 400 MissingSessionID (rc.16 on Northwind; proved with curl by the lead, 3 Nov 2026), while the model list still answers.
   */
  opencode?: boolean;
}

export { OPENCODE_SESSION, vyreUserAgent, vyreVersion } from "../../../../lib/user-agent.ts";
/**
 * The headers OpenCode wants on a request to an address of its own, whichever adapter sends it (a custom OpenAI-compatible endpoint pointed at opencode.ai too): the user agent always, and the
 * conversation's session id on a chat. Empty for any other address.
 */
export function opencodeHeaders(base: string, conversation?: string): Record<string, string> {
  if (!isOpencode(base)) return {};
  return { "user-agent": vyreUserAgent(), ...(conversation ? { [OPENCODE_SESSION]: conversation } : {}) };
}

function wireMessages(req: CallRequest, markPrefix: boolean): unknown[] {
  const ordered = orderSystem(req.system);
  const out: unknown[] = [];
  if (ordered.length > 0) {
    if (markPrefix) {
      const lastStable = ordered.reduce((n, b, i) => (b.stable ? i : n), -1);
      out.push({
        role: "system",
        content: ordered.map((b, i) => ({
          type: "text",
          text: b.text,
          ...(i === lastStable ? { cache_control: { type: "ephemeral" } } : {}),
        })),
      });
    } else out.push({ role: "system", content: ordered.map((b) => b.text).join("\n\n") });
  }
  let toolImages: ImagePart[] = [];
  const flushToolImages = (): void => {
    if (toolImages.length === 0) return;
    // tool messages take words only; their pictures follow as one user message before the next turn
    out.push({
      role: "user",
      content: [
        { type: "text", text: "Pictures from the tool results above:" },
        ...toolImages.map((i) => ({
          type: "image_url",
          image_url: { url: `data:${i.mediaType};base64,${i.data}` },
        })),
      ],
    });
    toolImages = [];
  };
  for (const m of req.messages) {
    if (m.role === "tool") {
      out.push({ role: "tool", tool_call_id: m.callId, content: m.content });
      if (m.images && m.images.length > 0) toolImages.push(...m.images);
      continue;
    }
    flushToolImages();
    if (m.role === "user")
      out.push({
        role: "user",
        // with pictures the content is a list of parts, each picture as a data address; words alone stay a plain string, as before
        content:
          m.images && m.images.length > 0
            ? [
                { type: "text", text: m.text },
                ...m.images.map((i) => ({
                  type: "image_url",
                  image_url: { url: `data:${i.mediaType};base64,${i.data}` },
                })),
              ]
            : m.text,
      });
    else {
      out.push({
        role: "assistant",
        content: m.text === "" ? null : m.text,
        ...(m.calls.length > 0
          ? {
              tool_calls: m.calls.map((c) => ({
                id: c.id,
                type: "function",
                function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) },
              })),
            }
          : {}),
      });
    }
  }
  flushToolImages();
  if (req.operator) out.push({ role: "user", content: operatorBlock(req.operator, req.operatorTag) });
  return out;
}

interface PartialCall {
  id: string;
  name: string;
  args: string;
}

function decoder(): StreamDecoder {
  const calls = new Map<number, PartialCall>();
  let flushed = false;
  const flush = (): Decoded[] => {
    if (flushed) return [];
    flushed = true;
    const out: Decoded[] = [];
    for (const index of [...calls.keys()].sort((a, b) => a - b)) {
      const c = calls.get(index);
      if (!c) continue;
      let input: unknown = {};
      if (c.args.trim() !== "") {
        try {
          input = JSON.parse(c.args);
        } catch {
          out.push({
            type: "error",
            status: 200,
            code: "provider.bad_response",
            message: `Tool call ${c.name} arrived with unreadable arguments.`,
          });
          continue;
        }
      }
      const call: ToolCall = { id: c.id || `call_${index}`, name: c.name, input };
      out.push({ type: "tool_call", call });
    }
    calls.clear();
    return out;
  };
  return {
    push(ev: SseEvent): Decoded[] {
      const data = ev.data.trim();
      if (data === "[DONE]") return flush();
      let j: Record<string, any>;
      try {
        j = JSON.parse(data) as Record<string, any>;
      } catch {
        return [];
      }
      if (j["error"]) {
        const e = j["error"] as Record<string, any>;
        const status = typeof e["code"] === "number" ? e["code"] : 200;
        return [
          {
            type: "error",
            status,
            code: typeof e["code"] === "string" ? e["code"] : String(e["type"] ?? "error"),
            message: String(e["message"] ?? "The provider reported an error."),
          },
        ];
      }
      const out: Decoded[] = [];
      const choice = (j["choices"] as Array<Record<string, any>> | undefined)?.[0];
      const delta = choice?.["delta"] as Record<string, any> | undefined;
      if (delta) {
        const reasoning = delta["reasoning_content"] ?? delta["reasoning"];
        if (typeof reasoning === "string" && reasoning !== "") out.push({ type: "thinking", text: reasoning });
        if (typeof delta["content"] === "string" && delta["content"] !== "")
          out.push({ type: "text", text: delta["content"] });
        for (const t of (delta["tool_calls"] as Array<Record<string, any>> | undefined) ?? []) {
          const index = typeof t["index"] === "number" ? t["index"] : calls.size;
          const cur = calls.get(index) ?? { id: "", name: "", args: "" };
          if (typeof t["id"] === "string" && t["id"] !== "") cur.id = t["id"];
          const fn = t["function"] as Record<string, any> | undefined;
          if (typeof fn?.["name"] === "string") cur.name += fn["name"];
          if (typeof fn?.["arguments"] === "string") cur.args += fn["arguments"];
          calls.set(index, cur);
        }
      }
      const reason = choice?.["finish_reason"] as string | null | undefined;
      if (reason) {
        out.push(...flush());
        out.push({
          type: "stop",
          reason:
            reason === "tool_calls" || reason === "function_call"
              ? "tool_use"
              : reason === "length"
                ? "length"
                : reason === "content_filter"
                  ? "filtered"
                  : reason === "stop"
                    ? "end"
                    : "other",
        });
      }
      // the model the provider says it ran: what a turn on OpenRouter's own default records
      if (typeof j["model"] === "string" && j["model"] !== "")
        out.push({ type: "usage", usage: { model: j["model"] as string } });
      const u = j["usage"] as Record<string, any> | undefined;
      if (u) {
        const usage: Partial<Usage> = {};
        if (typeof u["prompt_tokens"] === "number") usage.inputTokens = u["prompt_tokens"];
        if (typeof u["completion_tokens"] === "number") usage.outputTokens = u["completion_tokens"];
        const d = u["prompt_tokens_details"] as Record<string, any> | undefined;
        if (typeof d?.["cached_tokens"] === "number") usage.cacheReadTokens = d["cached_tokens"];
        if (typeof d?.["cache_write_tokens"] === "number") usage.cacheWriteTokens = d["cache_write_tokens"];
        const c = u["completion_tokens_details"] as Record<string, any> | undefined;
        if (typeof c?.["reasoning_tokens"] === "number") usage.reasoningTokens = c["reasoning_tokens"];
        if (typeof u["cost"] === "number" && Number.isFinite(u["cost"])) usage.costUsd = u["cost"];
        out.push({ type: "usage", usage });
      }
      return out;
    },
    end: flush,
  };
}

/** Models OpenAI said take reasoning_effort only as "none" when a request carries function tools (learned from its own refusal, for this process). */
const EFFORT_NONE_WITH_TOOLS = new Set<string>();

export function openaiCompatible(o: CompatOptions): ProviderAdapter {
  return {
    ...(o.router ? { defaultsModel: true } : {}),
    ...(o.modelFilter ? { chatModels: o.modelFilter } : {}),
    id: o.id,
    defaultBase: o.base,
    defaultMaxOutput: o.defaultMaxOutput,
    inputIncludesCache: true,
    ...(o.images ? { images: true } : {}),
    modelName: (m) => (m.startsWith(`${o.id}/`) ? m.slice(o.id.length + 1) : m),
    request(req: CallRequest): WireRequest {
      // Reasoning effort: OpenAI's own `reasoning_effort` for its reasoning models (o-series, gpt-5), OpenRouter's `reasoning.effort` for any routed model. Max is high: the highest both name.
      const level = req.effort === undefined ? undefined : req.effort === "max" ? "high" : req.effort;
      const tools = sortTools(req.tools).map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema ?? { type: "object", properties: {} },
        },
      }));
      // a model OpenAI said takes reasoning_effort only as "none" when the request carries function tools (amend below) gets "none" with tools from then on
      const noneWithTools = o.id === "openai" && tools.length > 0 && EFFORT_NONE_WITH_TOOLS.has(req.model);
      const reasoning = noneWithTools
        ? { reasoning_effort: "none" }
        : level === undefined
          ? {}
          : o.id === "openai" && /^(o\d|gpt-5)/.test(req.model)
            ? { reasoning_effort: level }
            : o.router
              ? { reasoning: { effort: level } }
              : {};
      const mark = o.router && req.model.startsWith("anthropic/");
      return {
        path: "/chat/completions",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          ...(o.router ? { "x-title": "Vyre" } : {}),
          ...(o.opencode
            ? { "user-agent": vyreUserAgent(), [OPENCODE_SESSION]: req.conversation ?? req.prefixHash }
            : {}),
        },
        body: {
          // OpenRouter runs a request that names no model on the account's default: the field is left out, never sent empty
          ...(req.model !== "" || !o.router ? { model: req.model } : {}),
          stream: true,
          stream_options: { include_usage: true },
          [o.tokenField]: req.maxOutputTokens,
          ...(o.cacheKey ? { prompt_cache_key: req.prefixHash } : {}),
          ...(o.router ? { usage: { include: true }, provider: { data_collection: "deny" } } : {}),
          ...(tools.length > 0 ? { tools } : {}),
          // several independent calls in one step, when the provider takes the switch (OpenAI, OpenRouter, xAI, OpenCode Go); a local or custom server is left to its own default
          ...(tools.length > 0 && o.parallelCalls === true ? { parallel_tool_calls: true } : {}),
          ...reasoning,
          messages: wireMessages(req, mark),
        },
      };
    },
    // OpenAI refuses reasoning_effort with function tools on /v1/chat/completions for some models, and says to send "none" (gate, 13 Nov 2026: gpt-5.6-luna). The request goes once more
    // with "none", tools kept, and the model is remembered for this process. Any other refusal is the turn's error.
    ...(o.id === "openai"
      ? {
          amend(req: CallRequest, wire: WireRequest, status: number, text: string): WireRequest | undefined {
            const body = wire.body as Record<string, unknown>;
            if (status !== 400 || !Array.isArray(body["tools"]) || body["reasoning_effort"] === "none")
              return undefined;
            if (!/reasoning_effort/i.test(text) || !/tools/i.test(text) || !/none/i.test(text)) return undefined;
            EFFORT_NONE_WITH_TOOLS.add(req.model);
            return { ...wire, body: { ...body, reasoning_effort: "none" } };
          },
        }
      : {}),
    decoder,
    modelsRequest: () => ({
      path: "/models",
      headers: o.opencode ? { "user-agent": vyreUserAgent() } : {},
      ...(o.modelsUrl ? { url: o.modelsUrl } : {}),
    }),
    parseModels(json): ModelInfo[] {
      const rows =
        (
          json as {
            data?: Array<{
              id?: unknown;
              name?: unknown;
              context_length?: unknown;
              context_window?: unknown;
              max_context_length?: unknown;
              max_input_tokens?: unknown;
              max_model_len?: unknown;
              top_provider?: { context_length?: unknown };
            }>;
          } | null
        )?.data ?? [];
      return rows
        .filter((r) => typeof r.id === "string" && (o.modelFilter === undefined || o.modelFilter.test(String(r.id))))
        .map((r) => {
          // OpenRouter and OpenCode say context_length; others context_window, max_input_tokens, or (vLLM, local servers) max_model_len
          const ctx = [
            r.context_length,
            r.context_window,
            r.max_input_tokens,
            r.max_context_length,
            r.max_model_len,
            r.top_provider?.context_length,
          ].find((v) => typeof v === "number" && v > 0) as number | undefined;
          return {
            id: String(r.id),
            ...(typeof r.name === "string" ? { label: r.name } : {}),
            ...(ctx !== undefined ? { contextTokens: ctx } : {}),
          };
        });
    },
  };
}

export const openai = openaiCompatible({
  id: "openai",
  parallelCalls: true,
  images: true,
  base: "https://api.openai.com/v1",
  tokenField: "max_completion_tokens",
  cacheKey: true,
  router: false,
  modelFilter: /^(gpt|o\d|chatgpt|codex)/i,
  defaultMaxOutput: 16_384,
});
export const openrouter = openaiCompatible({
  id: "openrouter",
  parallelCalls: true,
  images: true,
  base: "https://openrouter.ai/api/v1",
  tokenField: "max_tokens",
  cacheKey: false,
  router: true,
  defaultMaxOutput: 16_384,
});
export const xai = openaiCompatible({
  id: "xai",
  parallelCalls: true,
  images: true,
  base: "https://api.x.ai/v1",
  tokenField: "max_tokens",
  cacheKey: false,
  router: false,
  defaultMaxOutput: 16_384,
});

// OpenCode Go (opencode.ai docs, 30 Oct 2026): chat completions at /inference/go/openai/v1/chat/completions, the model list at /inference/go/v1/models. Auth is a bearer key from the OpenCode Console (the docs
// show the key being pasted into /connect and do not name the header; Bearer is the OpenAI-compatible default). Needs a real account to prove. Models behind other wire formats (Responses, Anthropic Messages) are not served by this adapter.
export const opencodeGo = openaiCompatible({
  id: "opencode_go",
  parallelCalls: true,
  base: "https://opencode.ai/inference/go/openai/v1",
  tokenField: "max_tokens",
  cacheKey: false,
  router: false,
  defaultMaxOutput: 16_384,
  modelsUrl: "https://opencode.ai/inference/go/v1/models",
  opencode: true,
});
/** A server on this computer or network that speaks Chat Completions (Ollama at :11434, LM Studio at :1234, llama.cpp server at :8080). No key. The account names its own address. */
export const local = openaiCompatible({
  id: "local",
  base: "http://localhost:11434/v1",
  tokenField: "max_tokens",
  cacheKey: false,
  router: false,
  defaultMaxOutput: 8_192,
});
/** An endpoint a Space registered (providers.custom_add). The account names the address; the key, when there is one, comes from the Vault by handle. */
export const custom = openaiCompatible({
  id: "custom",
  base: "https://invalid.example/v1",
  tokenField: "max_tokens",
  cacheKey: false,
  router: false,
  defaultMaxOutput: 8_192,
});

/** The base a local server's address means: `http://localhost:11434` and `http://localhost:11434/v1` both reach `/v1`. */
export function withV1(address: string): string {
  const u = address.replace(/\/+$/, "");
  return /\/v1$/.test(u) ? u : `${u}/v1`;
}
