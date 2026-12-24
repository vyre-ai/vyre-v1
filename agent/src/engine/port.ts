// The model port (team/v1/DESIGN-one-engine.md): the one thing that differs between AI accounts. A port moves one model step: the conversation and the tool definitions go in, text,
// thinking, tool calls, usage and a stop come back. Everything else a turn does (the tool loop, approvals, steering, Stop, compaction, the session's log, usage records) is the engine's
// loop (loop.ts), the same for every port. A key goes direct to its vendor's API (ports/key.ts); a subscription port runs the vendor's own client and is a file of its own.
import type { ApiTool, Decoded, Msg, SystemBlock, ToolCall, Usage } from "../drivers/api/types.ts";
import type { Effort } from "../turn-engine/types.ts";

export type PortKind = "key" | "claude_code" | "chatgpt";

/** What a port can do. The parity suite (agent/tests/engine.parity.test.ts) reads these, so a gap is a named row and never a silent skip. */
export interface PortCaps {
  /** Text arrives as deltas (false: a whole message at a time). */
  readonly streams: boolean;
  /** The port keeps a live conversation upstream that must be kept in step with the loop's log (a vendor program). */
  readonly holdsUpstream: boolean;
  /** A message can be written into a running step. Without it the loop steers at the step boundary, which every port has. */
  readonly steersInStep: boolean;
  /** Pictures can travel in a user message. */
  readonly images: boolean;
  /** The port can read the account's limit windows. */
  readonly limitMeter: boolean;
}

/** One model step in, provider neutral. Each port maps it to its own wire. */
export interface StepRequest {
  model: string;
  system: readonly SystemBlock[];
  tools: readonly ApiTool[];
  /** The loop's log, already compacted. */
  messages: readonly Msg[];
  /**
   * What changes from turn to turn (the time, the screen, what the agent waits on, what memory recalled), as one text for the end of the conversation. A port that has a system role
   * in the conversation sends it as a system message after the last message; the others send it as a delimited block in a user message (prefix.ts operatorBlock). It is never
   * part of the system text, so the system text and the tool list stay the same bytes from turn to turn.
   */
  operator?: string;
  /** The session's random tag: where the operator message is a delimited block, the tag is part of its name and the system text says so, so nothing else can forge it. */
  operatorTag?: string;
  maxOutputTokens: number;
  effort?: Effort;
  /** Hash of the stable system blocks and the tool list (drivers/api/prefix.ts). */
  prefixHash: string;
  /** A stable id of the conversation: the same for every turn of one agent in one chat. */
  conversation?: string;
}

/** One model step out. The last event is `stop` or `error`, or the stream simply ends. */
export type PortEvent = Decoded | { type: "limits"; window: "session" | "week"; pct: number; resetsAt?: number };

export interface ModelPort {
  readonly kind: PortKind;
  /** The vendor or endpoint: "anthropic", "openai", "google", "claude_code" and so on. Usage and windows are kept per id. */
  readonly id: string;
  readonly caps: PortCaps;
  /** Output cap when the agent sets none. */
  readonly defaultMaxOutput: number;
  /** The vendor counts cached tokens inside its input count (OpenAI style); otherwise the loop adds them. */
  readonly inputIncludesCache: boolean;
  /** The vendor runs a request that names no model on the account's default (OpenRouter). Every other port refuses an empty model before anything is sent. */
  readonly defaultsModel?: boolean;
  /** The model name the vendor takes for a Vyre model id. */
  modelName(model: string): string;
  step(req: StepRequest, signal: AbortSignal): AsyncIterable<PortEvent>;
  /** caps.steersInStep only: write a message into the running step. False when it could not, and the loop steers at the boundary. */
  steer?(msg: Msg): boolean;
  /** caps.holdsUpstream only: drop the upstream conversation; the next step seeds a new one from the log it carries. */
  reset?(): Promise<void>;
  close?(): Promise<void>;
  /** Requests the port retried on its own (a key port's backoff), for the session's stats. */
  retries?(): number;
}

export type { ToolCall, Usage };
