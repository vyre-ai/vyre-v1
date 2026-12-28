// API drivers (ARCH 6.6, spec 4.14): our own tool loop over each provider's streaming HTTP API. The shapes here are provider neutral; every provider file maps them to its wire format.
// Nothing in this folder holds a key. An account is named by its Vault handle and the Authorizer port returns the auth headers at the HTTP layer (ARCH 6.4).
import type { DriverEvent, Effort } from "../../turn-engine/types.ts";

export type ProviderId = "anthropic" | "openai" | "openrouter" | "google" | "xai";
export const PROVIDER_IDS: readonly ProviderId[] = ["anthropic", "openai", "openrouter", "google", "xai"];
/** OpenAI-compatible endpoints (openai.ts): OpenCode Go at its own address, a local server (Ollama, LM Studio, llama.cpp) with no key, and a custom endpoint a Space registered. */
export type CompatId = "opencode_go" | "local" | "custom";
export const COMPAT_IDS: readonly CompatId[] = ["opencode_go", "local", "custom"];
/** Every id an API driver can have. */
export type ApiId = ProviderId | CompatId;
export const API_IDS: readonly ApiId[] = [...PROVIDER_IDS, ...COMPAT_IDS];

/** A tool as the model sees it. The list is sorted by name before it is sent so the cached prefix never changes by accident. */
export interface ApiTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

/** One block of the system prompt. Stable blocks (guide, VYRE.md, AGENT.md, MAP.md) carry the cache marker; volatile ones (pointer block, clock) come after it. */
export interface SystemBlock {
  text: string;
  stable: boolean;
  /** The words quote what people, files, pages or tools said (a recalled fact, the chat so far, a screen title): in the operator message they are marked as data, one block at a time. */
  data?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** The conversation a provider call is built from. Rebuilt from the thread on every send; the only state kept between sends is the connection. */
export type Msg =
  | {
      role: "user";
      text: string;
      /** Files the person attached to their own message (attachment lines, agent/src/turn-engine/attached.ts): kept in the session's log as ids. */
      files?: string[];
      /** The pictures among them, read for this send only and never stored (agent/src/engine/loop.ts). Sent by a port whose caps say it takes images. */
      images?: ImagePart[];
    }
  | { role: "assistant"; text: string; calls: ToolCall[] }
  | {
      role: "tool";
      callId: string;
      name: string;
      content: string;
      ok: boolean;
      /** File ids of pictures this result carries (a screenshot, a picture read from Files): kept in the log as ids, never bytes. */
      pictures?: string[];
      /** The pictures above, read for this send only (agent/src/engine/rows.ts withImages). */
      images?: ImagePart[];
    };

/** A picture as a provider takes it inline: its type and its bytes in base64. */
export interface ImagePart {
  mediaType: string;
  data: string;
}

export interface CallRequest {
  model: string;
  system: readonly SystemBlock[];
  tools: readonly ApiTool[];
  messages: readonly Msg[];
  /** What changes from turn to turn, for the end of the conversation (engine/port.ts StepRequest.operator). */
  operator?: string;
  /** The session's random tag for the delimited form of the operator message (the system text names it). */
  operatorTag?: string;
  maxOutputTokens: number;
  /** The agent's effort in this chat; a provider sends it only for models that take one (anthropic.ts, openai.ts). */
  effort?: Effort;
  /** Hash of the stable system blocks and the tool list (prefix.ts). */
  prefixHash: string;
  /** A stable id of the conversation (session.ts conversationId): the same for every turn of one agent in one chat. OpenCode Go refuses a request without it (x-opencode-session). */
  conversation?: string;
}

export interface WireRequest {
  /** Path (and query) under the base address. */
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Reasoning tokens inside outputTokens, when the provider counts them apart. */
  reasoningTokens?: number;
  /** The provider's own price for the call in dollars (OpenRouter's usage.cost). */
  costUsd?: number;
  /** The model the provider says it ran (a chunk's "model"), for a request that named none and ran on the provider's default. */
  model?: string;
}

/** What a decoder yields for one server-sent event. */
export type Decoded =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "usage"; usage: Partial<Usage> }
  | { type: "stop"; reason: "end" | "tool_use" | "length" | "filtered" | "other" }
  | {
      type: "error";
      status: number;
      code?: string;
      message: string;
      /** A refusal for a limit that said when to come back (Retry-After). */ retryAfterMs?: number;
      /** The Gate task a held key use waits on (code engine.key_held). */ taskId?: string;
    };

export interface SseEvent {
  event: string;
  data: string;
}

/** One decoder per call: it may keep state (partial tool-call arguments), never a buffer of text. */
export interface StreamDecoder {
  push(ev: SseEvent): Decoded[];
  /** The stream ended: whatever is still open is closed. */
  end(): Decoded[];
}

export interface ProviderAdapter {
  readonly id: ApiId;
  readonly defaultBase: string;
  /** The model name the provider's own API takes ("anthropic/claude-x" for the Anthropic driver is "claude-x"). */
  modelName(model: string): string;
  /** Default output cap when the agent sets none. */
  readonly defaultMaxOutput: number;
  /**
   * The provider runs a request that names no model on the account's own default, so such a request goes out without a model field (never an empty string), not refused. OpenRouter only:
   * its API reference for the chat completions request says "If the model parameter is omitted, the user or payer's default is used" (openrouter.ai/docs, request schema; checked against the
   * documentation, not the live API). Every other provider answers 400 to a request with no model, so the session refuses it in plain words first.
   */
  readonly defaultsModel?: boolean;
  /** The provider's chat models, by id (OpenAI's list also holds image, speech and embedding models): what a turn may run on when nothing names a model. */
  readonly chatModels?: RegExp;
  /** True when the provider's input token count already includes cached tokens (OpenAI style). Anthropic reports them apart, so the session adds them. */
  readonly inputIncludesCache: boolean;
  /** The provider takes pictures inline in a user message. A local or custom OpenAI-compatible server is not assumed to. */
  readonly images?: boolean;
  request(req: CallRequest): WireRequest;
  /** A request the provider refused and said how to fix (a 4xx before any output): the corrected request, which the session sends once. Undefined when the refusal is not one it knows. */
  amend?(req: CallRequest, wire: WireRequest, status: number, text: string): WireRequest | undefined;
  decoder(): StreamDecoder;
  /** `url` is set when the model list lives outside the base address (OpenCode Go). */
  modelsRequest(): { path: string; headers: Record<string, string>; url?: string };
  parseModels(json: unknown): ModelInfo[];
}

/** `contextTokens`: the window the provider's own list says for it, when it does. */
export interface ModelInfo {
  id: string;
  label?: string;
  contextTokens?: number;
}

/** An account as a driver sees it: the Vault handle, and the address when the account names its own (OpenAI-compatible endpoints). */
/** `keyless`: the account has no key (a local server); the authorizer returns no headers and never asks the Vault. */
export interface AccountRef {
  ref: string;
  base?: string;
  keyless?: boolean;
}

/** Auth headers for one account, built at the HTTP layer from the Vault. The key never reaches module code. */
export type Authorizer = (account: AccountRef, provider: ApiId) => Promise<Record<string, string>>;

export type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<FetchResponse>;
export interface FetchResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body: AsyncIterable<Uint8Array> | null;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export type { DriverEvent };
