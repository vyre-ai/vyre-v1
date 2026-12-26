// Agent tool surface (ARCH 6.7, spec "Vyre is the agent's native environment"). A tool is one capability (or an agentTools wrapper of one) as the model sees it.
import type { Level } from "../../../packages/contracts/src/types.ts";

export type { Level };
export type Effects = "read" | "write" | "outward";
export type PlanModeRule = "allowed" | "blocked";
export type LocalKind = "terminal" | "chrome" | "screen" | "files" | "none";

export const LEVEL_RANK: Readonly<Record<Level, number>> = Object.freeze({ view: 1, use: 2, edit: 3, manage: 4 });

export interface ToolDef {
  name: string;
  cap: string;
  v: number;
  toolset: string;
  summary: string;
  inputSchema: unknown;
  effects: Effects;
  planMode: PlanModeRule;
  /** Level the capability needs on its resource. */
  level: Level;
  deferred: boolean;
  blocks: string[];
  /** Executes where the target lives (agent computer, device). Only these are governed by Ask, Allow and Auto. */
  local: LocalKind;
  /** The capability has a Gate rule (outward or risky acts). */
  gated: boolean;
  /** The capability needs an idempotency key (`create`): the tool layer makes one, so the model is not shown it (agent/src/tools/fill.ts). */
  keyed?: boolean;
  /** The capability REQUIRES a chat (`threadId`) and the tool layer fills it with the chat the agent is in when the model names none (agent/src/tools/fill.ts). A tool that takes a chat as a filter never has it filled. */
  thread?: boolean;
  /** The capability works in a Team Space only: a Personal Space refuses it (host/src/invoke.ts personalMatrix). */
  team?: boolean;
  /** What the capability acts on: the resource type and the JSON pointer of its id in the input. Absent for a capability with no single target. */
  resource?: { type: string; id: string };
}

/** The slices of generated/registry.json and generated/mcp-tools.json this module reads. */
export interface RegistryCapRow {
  name: string;
  v: number;
  level: Level;
  effects: Effects;
  gate?: unknown;
  teamOnly?: boolean;
  resource?: { type: string; id?: string } | null;
}
export interface McpToolRow {
  name: string;
  cap: string | null;
  v: number;
  toolset: string;
  description: string;
  inputSchema: unknown;
  effects: Effects;
  planMode: PlanModeRule;
  deferred: boolean;
  blocks?: readonly string[];
  local?: string;
}
export interface AgentToolRow {
  name: string;
  local?: string;
}

export interface Catalog {
  all: readonly ToolDef[];
  byName(name: string): ToolDef | undefined;
}

export type Refusal = "plan_mode" | "ask_level" | "ask_scope" | "agent_denied" | "engineer" | "no_access";

export interface ThreadFacts {
  threadId: string;
  kind: "chat" | "channel" | "thread" | "ask" | "run" | "helper" | "console";
  /** Ask panes: the object being looked at. */
  scope?: { type: string; id: string };
  planMode: boolean;
  /**
   * The chat's mode (threads.set_mode). "ask": a tool that changes or sends something is held for a yes before it runs (the Gate parks it). "auto": tools run at once, and the Gate still holds whatever leaves Vyre.
   * "never": as auto, and what the Gate would hold is refused at once, so nothing waits (host/src/invoke.ts).
   * "plan" is the same as planMode true. Absent: no mode is known (a step, an outside caller), and nothing extra is held.
   */
  mode?: "ask" | "auto" | "plan" | "never";
}

export interface AgentRules {
  /** Tool names or toolset names. Empty or missing = everything the asker may do. */
  allow?: readonly string[];
  /** Tool names or toolset names. Deny wins over allow. */
  deny?: readonly string[];
}

export interface ToolCtx {
  space: string;
  agentId: string;
  /** Whose access the call is intersected with: the asker, or for a routine its setter. */
  asker: string;
  thread: ThreadFacts;
  rules?: AgentRules;
  /** A short list for this session: only these are listed, everything else it may use is found with tool_search. Listing grants nothing, so this changes only what the model reads. */
  few?: ReadonlySet<string>;
  /** The lists as they are now, for work that goes on while a person can change them (a running script). Throws when they cannot be read. */
  rulesNow?(): Promise<AgentRules>;
  /** AI provider of the running engine, for label vs provider. */
  provider?: string;
  turnId?: string;
  /** When the turn began (ms), when the engine says: a file, record or task this agent never read in the turn is written on the version it had then, so a change since then refuses the write (agent/src/tools/versions.ts). */
  turnStartedAt?: number;
  /** What identifies this one call of a tool: the model's tool-call id (API engines), or the session and request id of the call (CLI engines over MCP). A transport retry of the call carries the same one. */
  callId?: string;
  runId?: string;
  /** Set only by the API driver's own tool path, where an earlier result stays in the model's view until the driver compacts (agent/src/tools/repeat-read.ts). Never set for a CLI engine. */
  repeatSafe?: true;
  trace?: { traceId: string; spanId: string; parent?: string };
  /** What the person this turn is for typed in the chat: a word of their own passes the probe guard. Never proof that they asked for anything else. */
  said?: string;
}

export interface ToolResult {
  ok: boolean;
  content: unknown;
}

export interface ToolSet {
  /** Asker's level on the Ask scope; "manage" outside Ask threads (the invoke pipeline still intersects); null = no access to the scope. */
  level: Level | null;
  /** The default listed set for this turn. */
  listed: ToolDef[];
  /** Deferred tools reachable through tool_search, already filtered the same way. */
  searchable: ToolDef[];
}
